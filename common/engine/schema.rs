use xsd_schema::{
    SchemaSet, parse_schema_only, process_loaded_schemas,
    validation::{CollectingValidationSink, SchemaValidator, ValidationFlags, drive_quick_xml},
};

pub fn validate<'a>(
    xml: &str,
    parts: impl Iterator<Item = &'a str>,
) -> Result<String, Box<dyn std::error::Error>> {
    if xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY") {
        return Err("Invalid XML".into());
    }
    let mut schemas = SchemaSet::xsd11();
    for (i, schema) in parts.enumerate() {
        if i >= 128 || schema.contains("<!DOCTYPE") || schema.contains("<!ENTITY") {
            return Err("Invalid schema".into());
        }
        parse_schema_only(schema.as_bytes(), &format!("memory-{i}.xsd"), &mut schemas)?;
    }
    process_loaded_schemas(&mut schemas)?;
    let validator = SchemaValidator::new(&schemas, ValidationFlags::default());
    let mut errors = Vec::new();
    let mut warnings = Vec::new();
    let sink = CollectingValidationSink {
        errors: &mut errors,
        warnings: &mut warnings,
    };
    let mut runtime = validator.start_run(sink);
    drive_quick_xml(xml.as_bytes(), &mut runtime, &schemas)?;
    drop(runtime);
    Ok(errors
        .iter()
        .take(32)
        .map(|e| {
            format!(
                "{} {}",
                e.instance_path().map(|p| p.to_string()).unwrap_or_default(),
                e
            )
        })
        .collect::<Vec<_>>()
        .join("\n"))
}
