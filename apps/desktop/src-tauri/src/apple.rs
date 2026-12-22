// macOS-specific counterpart to the other keyring backends.
use keyring_core::Error;
use std::ffi::{CString, c_char, c_void};

unsafe extern "C" {
    fn tgam_read(
        service: *const c_char,
        account: *const c_char,
        context: *mut c_void,
        copy: extern "C" fn(*mut c_void, *const u8, usize),
    ) -> i32;
    fn tgam_write(
        service: *const c_char,
        account: *const c_char,
        bytes: *const u8,
        size: usize,
    ) -> i32;
    fn tgam_delete(service: *const c_char, account: *const c_char) -> i32;
}

fn check(status: i32) -> Result<(), Error> {
    match status {
        0 => Ok(()),
        -25300 => Err(Error::NoEntry), // errSecItemNotFound
        _ => Err(Error::NoStorageAccess(
            format!("Keychain status {status}").into(),
        )),
    }
}

pub struct Entry {
    service: CString,
    account: CString,
}
impl Entry {
    pub fn new(service: &str, account: &str) -> Result<Self, std::ffi::NulError> {
        Ok(Self {
            service: CString::new(service)?,
            account: CString::new(account)?,
        })
    }
    pub fn get_secret(&self) -> Result<Vec<u8>, Error> {
        extern "C" fn copy(context: *mut c_void, bytes: *const u8, size: usize) {
            if size != 0 {
                // SAFETY: synchronous, exclusive callback while NSData is alive.
                unsafe {
                    (*context.cast::<Vec<u8>>())
                        .extend_from_slice(std::slice::from_raw_parts(bytes, size))
                };
            }
        }
        let mut out = Vec::new();
        // SAFETY: all arguments live until the synchronous call returns.
        check(unsafe {
            tgam_read(
                self.service.as_ptr(),
                self.account.as_ptr(),
                &raw mut out as *mut c_void,
                copy,
            )
        })?;
        Ok(out)
    }
    pub fn get_password(&self) -> Result<String, Error> {
        String::from_utf8(self.get_secret()?).map_err(|e| Error::BadEncoding(e.into_bytes()))
    }
    pub fn set_password(&self, value: &str) -> Result<(), Error> {
        self.set_secret(value.as_bytes())
    }
    pub fn set_secret(&self, value: &[u8]) -> Result<(), Error> {
        // SAFETY: the bridge copies the bytes before returning.
        check(unsafe {
            tgam_write(
                self.service.as_ptr(),
                self.account.as_ptr(),
                value.as_ptr(),
                value.len(),
            )
        })
    }
    pub fn delete_credential(&self) -> Result<(), Error> {
        // SAFETY: service and account remain valid C strings for this call.
        check(unsafe { tgam_delete(self.service.as_ptr(), self.account.as_ptr()) })
    }
}

use crate::{EXPIRED, Result as AppResult, State, text};
use std::{
    ffi::CStr,
    sync::mpsc,
    time::{Duration, Instant},
};

const FAILED: &str = "Apple Passwords unavailable. Sign in manually.";
type Selection = AppResult<Option<(String, String)>>;
type Completion = extern "C" fn(*mut c_void, *const c_char, *const c_char, bool);
unsafe extern "C" {
    fn tgam_passwords_enabled(host: *const c_char) -> bool;
    fn tgam_pick(window: *mut c_void, context: *mut c_void, done: Completion);
}

pub fn enabled(url: &str) -> bool {
    if cfg!(debug_assertions) || option_env!("TGAM_MACOS_AUTOFILL_URL") != Some(url) {
        return false;
    }
    let Ok(parsed) = crate::transport::parse(url) else {
        return false;
    };
    let Some(host) = parsed.domain() else {
        return false;
    };
    let Ok(host) = CString::new(host) else {
        return false;
    };
    // SAFETY: the host is borrowed only during this entitlement check.
    parsed.scheme() == "https" && unsafe { tgam_passwords_enabled(host.as_ptr()) }
}

extern "C" fn selected(
    context: *mut c_void,
    user: *const c_char,
    password: *const c_char,
    cancelled: bool,
) {
    // SAFETY: exactly one completion owns this sender. Both UTF-8 strings
    // belong to the credential and are copied before returning to AppKit.
    let tx = unsafe { Box::from_raw(context.cast::<mpsc::Sender<Selection>>()) };
    let result = if cancelled {
        Ok(None)
    } else if user.is_null() || password.is_null() {
        Err(FAILED.into())
    } else {
        unsafe {
            Ok(Some((
                CStr::from_ptr(user).to_string_lossy().into_owned(),
                CStr::from_ptr(password).to_string_lossy().into_owned(),
            )))
        }
    };
    let _ = tx.send(result);
}

pub struct Pending {
    name: String,
    secret: String,
    expires: Instant,
}

pub fn choose(
    window: &tauri::WebviewWindow,
    state: &State,
    server: &str,
) -> AppResult<serde_json::Value> {
    let label = window.label();
    {
        let mut d = state.lock().unwrap();
        if !enabled(&d.store.url(server)?) {
            return Err(FAILED.into());
        }
        let s = d.windows.get_mut(label).ok_or(EXPIRED)?;
        if s.server != server {
            return Err(EXPIRED.into());
        }
        s.password = None;
    }
    let anchor = window.ns_window().map_err(|_| FAILED)?;
    let (tx, rx) = mpsc::channel::<Selection>();
    // SAFETY: the bridge compares the opaque window pointer on the main
    // thread, never dereferences it and returns the sender exactly once.
    unsafe { tgam_pick(anchor, Box::into_raw(Box::new(tx)).cast(), selected) };
    let Some((name, secret)) = rx
        .recv_timeout(Duration::from_secs(120))
        .map_err(|_| FAILED)??
    else {
        return Ok(serde_json::Value::Null);
    };
    let mut d = state.lock().unwrap();
    let s = d.windows.get_mut(label).ok_or(EXPIRED)?;
    if s.server != server {
        return Err(EXPIRED.into());
    }
    let expires = Instant::now() + Duration::from_secs(120);
    s.password = Some(Pending {
        name: name.clone(),
        secret,
        expires,
    });
    let state = std::sync::Arc::downgrade(state);
    let label = label.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(expires.saturating_duration_since(Instant::now()));
        if let Some(state) = state.upgrade()
            && let Some(s) = state.lock().unwrap().windows.get_mut(&label)
        {
            s.password.take_if(|p| p.expires == expires);
        }
    });
    Ok(name.into())
}

pub fn login(
    state: &State,
    label: &str,
    server: &str,
    body: &serde_json::Value,
) -> AppResult<serde_json::Value> {
    let mut d = state.lock().unwrap();
    if body["applePassword"] == true && !enabled(&d.store.url(server)?) {
        return Err(FAILED.into());
    }
    let s = d.windows.get_mut(label).ok_or(EXPIRED)?;
    if s.server != server {
        return Err(EXPIRED.into());
    }
    let selected = s.password.take();
    if body["applePassword"] != true {
        return Ok(body.clone());
    }
    let selected = selected
        .filter(|p| p.expires > Instant::now() && p.name == text(body, "username"))
        .ok_or("Select your saved password again.")?;
    let mut login = body.clone();
    login.as_object_mut().unwrap().remove("applePassword");
    login["password"] = selected.secret.into();
    Ok(login)
}
