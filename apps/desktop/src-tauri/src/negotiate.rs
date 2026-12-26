use crate::text;
use curl::easy::{Auth, Easy2, Handler};
use serde_json::Value;
use std::ffi::CString;

pub fn configure<H: Handler>(easy: &mut Easy2<H>, request: &Value) -> Result<(), String> {
    let mode = text(request, "mode");
    let opts = &request["options"];
    let mut method = Auth::new();
    let mut username = text(opts, "username").to_owned();
    let mut password = text(opts, "password");
    let version = curl::Version::get();
    match mode {
        "NTLM" => {
            if !version.feature_ntlm() {
                return Err("NTLM is unavailable on this execution host.".into());
            }
            if opts["current"] == true {
                if !cfg!(windows) || !version.feature_sspi() {
                    return Err("Current session credentials require Windows SSPI.".into());
                }
                username.clear();
                password = "";
            } else {
                if username.is_empty() {
                    return Err("Enter the NTLM username.".into());
                }
                let domain = text(opts, "domain");
                if !domain.is_empty() {
                    username = format!("{domain}\\{username}");
                }
                if opts["version"] == 1 {
                    return Err("The local libcurl cannot select NTLMv1 explicitly.".into());
                }
            }
            method.ntlm(true);
        }
        "Digest" => {
            if username.is_empty() {
                return Err("Enter the Digest username.".into());
            }
            method.digest(true);
        }
        "Negotiate" => {
            if !version.feature_spnego() {
                return Err("SPNEGO is unavailable on this execution host.".into());
            }
            if !text(opts, "spn").is_empty() {
                return Err("Use Kerberos-only authentication for a custom SPN.".into());
            }
            username.clear();
            password = "";
            method.gssnegotiate(true);
            // GSSAPI can use its installed SPNEGO providers. Windows SSPI
            // additionally supports an explicit NTLM challenge on the wire.
            if cfg!(windows) && version.feature_sspi() && opts["ntlmFallback"] == true {
                method.ntlm(true);
            }
            let service = text(opts, "service");
            if !service.is_empty() {
                let name = CString::new(service).map_err(|_| "Invalid service name.")?;
                // CURLOPT_SERVICE_NAME (7.43.0) copies this NUL-terminated string.
                let rc = unsafe {
                    curl_sys::curl_easy_setopt(
                        easy.raw(),
                        curl_sys::CURLOPTTYPE_OBJECTPOINT + 236,
                        name.as_ptr(),
                    )
                };
                if rc != curl_sys::CURLE_OK {
                    return Err("This host cannot set a service principal name.".into());
                }
            }
        }
        _ => return Err("Unsupported authentication mechanism.".into()),
    }
    easy.username(&username)
        .and_then(|()| easy.password(password))
        .and_then(|()| easy.http_auth(&method))
        .and_then(|()| easy.max_redirections(4))
        .map_err(|_| "Could not configure request authentication.".to_owned())
}

pub fn used<H: Handler>(easy: &Easy2<H>) -> Option<&'static str> {
    let mut output: std::ffi::c_long = 0;
    // CURLINFO_HTTPAUTH_USED on libcurl 8.12+. Older builds return unknown option.
    let rc = unsafe {
        curl_sys::curl_easy_getinfo(
            easy.raw(),
            curl_sys::CURLINFO_LONG + 69,
            &mut output as *mut std::ffi::c_long,
        )
    };
    if rc != curl_sys::CURLE_OK {
        return None;
    }
    match output as std::ffi::c_ulong {
        curl_sys::CURLAUTH_NTLM => Some("NTLM"),
        curl_sys::CURLAUTH_DIGEST => Some("Digest"),
        curl_sys::CURLAUTH_GSSNEGOTIATE => Some("Negotiate"),
        _ => None,
    }
}

#[cfg(unix)]
fn ticket(spn: &str) -> Option<Vec<u8>> {
    unsafe extern "C" {
        fn tgam_ticket(spn: *const std::ffi::c_char, output: *mut u8, capacity: usize) -> usize;
    }
    let name = CString::new(spn).ok()?;
    let mut output = vec![0u8; 65536];
    // The bridge copies at most capacity bytes to this live output buffer
    // and retains neither pointer. The input is a valid NUL-terminated string.
    let size = unsafe { tgam_ticket(name.as_ptr(), output.as_mut_ptr(), output.len()) };
    output.truncate(size);
    (size > 0).then_some(output)
}

#[cfg(windows)]
fn ticket(spn: &str) -> Option<Vec<u8>> {
    use cross_krb5::{ClientCtx, InitiateFlags};
    let (_, token) = ClientCtx::new(InitiateFlags::DISABLE_MUTUAL_AUTH, None, spn, None).ok()?;
    Some(token.to_vec())
}

pub fn kerberos(request: &Value, url: &tauri::Url) -> Result<Option<String>, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let opts = &request["options"];
    if request["mode"] != "Negotiate"
        || (opts["ntlmFallback"] == true && opts["kerberosOnly"] != true)
    {
        return Ok(None);
    }
    let spn = text(opts, "spn");
    let service = text(opts, "service");
    let service = if service.is_empty() { "HTTP" } else { service };
    let target = if spn.is_empty() {
        format!(
            "{service}/{}",
            url.host_str().ok_or("Missing service hostname.")?
        )
    } else {
        spn.to_owned()
    };
    let bytes = ticket(&target)
        .ok_or("Kerberos service ticket unavailable. Check your session and SPN.")?;
    Ok(Some(format!(
        "Authorization: Negotiate {}",
        STANDARD.encode(bytes)
    )))
}

pub fn ntlm(options: &Value, challenge: Option<&str>) -> Result<String, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use ntlmclient::{Credentials, Flags, Message, NegotiateMessage};
    let invalid = "Invalid NTLM challenge.";
    let account = Credentials {
        username: text(options, "username").into(),
        password: text(options, "password").into(),
        domain: text(options, "domain").into(),
    };
    let workstation = text(options, "workstation");
    let version1 = options["version"] == 1;
    let mut flags = Flags::NEGOTIATE_UNICODE | Flags::NEGOTIATE_NTLM;
    if !version1 {
        flags |= Flags::NEGOTIATE_NTLM2_KEY | Flags::NEGOTIATE_TARGET_INFO;
    }
    let msg = if let Some(value) = challenge {
        let mut raw = STANDARD.decode(value).map_err(|_| invalid)?;
        if raw.len() < 32 || raw.get(..12) != Some(b"NTLMSSP\0\x02\0\0\0") {
            return Err(invalid.into());
        }
        let peer_flags = Flags::from_bits(u32::from_le_bytes(
            raw[20..24].try_into().map_err(|_| invalid)?,
        ))
        .ok_or(invalid)?;
        // The decoder requires the optional version and target-info field slots.
        if raw.len() < 56 {
            if peer_flags.contains(Flags::NEGOTIATE_VERSION)
                || raw.len() < 48 && peer_flags.contains(Flags::NEGOTIATE_TARGET_INFO)
            {
                return Err(invalid.into());
            }
            raw.resize(56, 0);
        }
        let Message::Challenge(data) = Message::try_from(raw.as_slice()).map_err(|_| invalid)?
        else {
            return Err(invalid.into());
        };
        let mut reply = if version1 {
            version_one(data.challenge, &account)
        } else {
            let target: Vec<u8> = data
                .target_information
                .iter()
                .flat_map(|entry| entry.to_bytes())
                .collect();
            ntlmclient::respond_challenge_ntlm_v2(
                data.challenge,
                &target,
                ntlmclient::get_ntlm_time(),
                &account,
            )
        };
        // The HTTP client never requests session-key exchange.
        reply.session_key.clear();
        reply.to_message(&account, workstation, flags)
    } else {
        flags |= Flags::REQUEST_TARGET;
        if !workstation.is_empty() {
            flags |= Flags::NEGOTIATE_WORKSTATION_SUPPLIED;
        }
        if !account.domain.is_empty() {
            flags |= Flags::NEGOTIATE_DOMAIN_SUPPLIED;
        }
        Message::Negotiate(NegotiateMessage {
            flags,
            supplied_domain: account.domain,
            supplied_workstation: workstation.into(),
            os_version: Default::default(),
        })
    };
    Ok(format!(
        "Authorization: NTLM {}",
        STANDARD.encode(msg.to_bytes().map_err(|_| "Invalid NTLM parameters.")?)
    ))
}

// ntlmclient 0.2.0 passes seven-byte material directly to an eight-byte
// cipher constructor. Expand each key with its DES parity slots per MS-NLMP.
fn version_one(
    challenge: [u8; 8],
    creds: &ntlmclient::Credentials,
) -> ntlmclient::ChallengeResponse {
    use des::{
        Des,
        cipher::{BlockEncrypt, KeyInit},
    };
    let mut bytes = [0u8; 21];
    bytes[..16].copy_from_slice(&ntlmclient::ntlm_v1_password_func(&creds.password));
    let mut response = Vec::with_capacity(24);
    for part in bytes.as_chunks::<7>().0 {
        let mut expanded = [0; 8];
        let mut packed = [0; 8];
        packed[1..].copy_from_slice(part);
        let bits = u64::from_be_bytes(packed);
        for (i, byte) in expanded.iter_mut().enumerate() {
            let base = ((bits >> (49 - i * 7)) as u8) << 1;
            *byte = base | u8::from(base.count_ones().is_multiple_of(2));
        }
        let mut block = challenge.into();
        Des::new(&expanded.into()).encrypt_block(&mut block);
        response.extend_from_slice(&block);
    }
    ntlmclient::ChallengeResponse {
        lm_response: response.clone(),
        ntlm_response: response,
        session_key: vec![],
    }
}
