#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--xml")) {
        return tgam_script::message::run();
    }
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--version")) {
        println!(
            "{}",
            concat!(env!("CARGO_BIN_NAME"), " ", env!("CARGO_PKG_VERSION"))
        );
        return;
    }
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--script-worker")) {
        return tgam_script::run();
    }
    tgam_lib::run();
}
