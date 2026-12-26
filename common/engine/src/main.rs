fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--xml")) {
        return tgam_script::message::run();
    }
    tgam_script::run();
}
