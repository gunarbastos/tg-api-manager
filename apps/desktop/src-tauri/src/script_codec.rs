use crate::{Result, text};
use base64::{Engine, engine::general_purpose::STANDARD};
use flate2::{
    Compression,
    read::{DeflateEncoder, GzEncoder, MultiGzDecoder, ZlibEncoder},
};
use serde_json::{Value, json};
use std::io::Read;

pub fn operate(data: &Value) -> Result<Value> {
    let limit = data["limit"]
        .as_u64()
        .filter(|n| (1..=10 * 1048576).contains(n))
        .ok_or("Invalid codec budget")?;
    let bytes = STANDARD
        .decode(text(data, "data"))
        .map_err(|_| "Invalid codec data")?;
    let source = bytes.as_slice();
    let level = data["level"].as_u64().unwrap_or(5);
    let format = text(data, "format");
    let decode = data["decode"] == true;
    if !decode
        && level
            > match format {
                "br" => 11,
                "zstd" => 22,
                _ => 9,
            }
    {
        return Err("Invalid compression level".into());
    }
    if decode && matches!(format, "zlib" | "deflate" | "raw") {
        // Read adapters may treat a truncated stream as EOF. Require an end marker.
        let mut decoder = flate2::Decompress::new(format != "raw");
        let mut out = vec![0; limit as usize + 1];
        let status = decoder
            .decompress(source, &mut out, flate2::FlushDecompress::Finish)
            .map_err(|e| e.to_string())?;
        if decoder.total_out() > limit {
            return Err("Codec output exceeds configured limit".into());
        }
        if status != flate2::Status::StreamEnd {
            return Err("Incomplete compressed data".into());
        }
        return Ok(json!(STANDARD.encode(&out[..decoder.total_out() as usize])));
    }
    let quality = Compression::new(level.min(9) as u32);
    let reader: Box<dyn Read + '_> = match (format, decode) {
        ("gzip", false) => Box::new(GzEncoder::new(source, quality)),
        ("gzip", true) => Box::new(MultiGzDecoder::new(source)),
        ("deflate" | "zlib", false) => Box::new(ZlibEncoder::new(source, quality)),
        ("raw", false) => Box::new(DeflateEncoder::new(source, quality)),
        ("br", false) => Box::new(brotli::CompressorReader::new(
            source,
            8192,
            level as u32,
            22,
        )),
        ("br", true) => Box::new(brotli::Decompressor::new(source, 8192)),
        ("zstd", true) => {
            let mut decoder =
                zstd::stream::read::Decoder::new(source).map_err(|e| e.to_string())?;
            decoder.window_log_max(24).map_err(|e| e.to_string())?;
            Box::new(decoder)
        }
        ("zstd", false) => Box::new(
            zstd::stream::read::Encoder::new(source, level as i32).map_err(|e| e.to_string())?,
        ),
        _ => return Err("Unsupported compression format".into()),
    };
    let mut result = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut result)
        .map_err(|e| e.to_string())?;
    if result.len() as u64 > limit {
        return Err("Codec output exceeds configured limit".into());
    }
    Ok(json!(STANDARD.encode(result)))
}

#[test]
fn roundtrips() {
    for fmt in ["gzip", "zlib", "raw", "br", "zstd"] {
        let mut data = json!({"format":fmt,"data":"AP+Afw==","limit":1024});
        data["data"] = operate(&data).unwrap();
        data["decode"] = json!(true);
        assert_eq!(operate(&data).unwrap(), "AP+Afw==");
        let mut cut = data.clone();
        let mut bytes = STANDARD.decode(cut["data"].as_str().unwrap()).unwrap();
        bytes.pop();
        cut["data"] = json!(STANDARD.encode(bytes));
        assert!(operate(&cut).is_err(), "accepted truncated {fmt}");
        data["limit"] = json!(3);
        assert!(operate(&data).is_err());
    }
}

pub fn preview(result: &mut crate::transport::Response) {
    let codes: Vec<_> = result
        .headers
        .iter()
        .filter(|(k, _)| k.eq_ignore_ascii_case("content-encoding"))
        .flat_map(|(_, value)| value.split(','))
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s != "identity")
        .collect();
    if codes.is_empty() {
        return;
    }
    result.decoding = Some("failed");
    if result.truncated || result.incomplete {
        return;
    }
    let Some(raw) = &result.raw else { return };
    let mut data = json!(raw);
    for format in codes.iter().rev() {
        let Ok(next) = operate(&json!({"format":format,"data":data,"limit":2097152,"decode":true}))
        else {
            return;
        };
        data = next;
    }
    if let Ok(bytes) = STANDARD.decode(data.as_str().unwrap_or_default()) {
        result.body = String::from_utf8_lossy(&bytes).into_owned();
        result.decoding = Some("decoded");
    }
}
