fn apple_bridge() {
    use std::{env, path::PathBuf, process::Command};
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let target = env::var("TARGET").unwrap();
    let object = out.join("apple.o");
    println!("cargo:rerun-if-changed=src/apple.m");
    println!("cargo:rerun-if-env-changed=SDKROOT");
    let mut cc = Command::new("clang");
    if let Some(sdk) = env::var_os("SDKROOT") {
        cc.arg("-isysroot").arg(sdk);
    }
    assert!(
        cc.args([
            "-target",
            &target,
            "-mmacosx-version-min=13.0",
            "-fobjc-arc",
            "-fblocks",
            "-c",
            "src/apple.m",
            "-o"
        ])
        .arg(&object)
        .status()
        .unwrap()
        .success()
    );
    let ar = if cfg!(target_os = "macos") {
        "ar"
    } else {
        "llvm-ar"
    };
    assert!(
        Command::new(ar)
            .arg("rcs")
            .arg(out.join("libtgam_apple.a"))
            .arg(object)
            .status()
            .unwrap()
            .success()
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=tgam_apple");
    for name in ["Security", "AppKit", "AuthenticationServices"] {
        println!("cargo:rustc-link-lib=framework={name}");
    }
}

fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        apple_bridge();
    }
    if std::env::var("CARGO_CFG_TARGET_FAMILY").as_deref() == Ok("unix") {
        println!("cargo:rerun-if-changed=src/kerberos.c");
        cc::Build::new()
            .file("src/kerberos.c")
            .compile("tgam_kerberos");
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rustc-link-lib=framework=GSS");
        } else {
            println!("cargo:rustc-link-lib=gssapi_krb5");
        }
    }
    let manifest =
        tauri_build::AppManifest::new().commands(&["profiles", "call", "cancel", "local", "agent"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("build Tauri");
}
