// Each invocation has a fresh driver connection. No pooling or retry across
// identities, workspace overrides, or changes to the selected environment.
use crate::text;
use serde_json::{Value, json};
type DriverResult = std::result::Result<Value, Box<dyn std::error::Error>>;
pub fn query(p: &Value, sql: &str, args: &[Value]) -> crate::Result<Value> {
    run(p, sql, args).map_err(|e| format!("{}: {e}", text(p, "driver")))
}
fn run(p: &Value, sql: &str, args: &[Value]) -> DriverResult {
    let host = text(p, "host");
    let port = |default: u16| {
        if text(p, "port").is_empty() {
            Ok(default)
        } else {
            text(p, "port").parse()
        }
    };
    let user = text(p, "username");
    let password = text(p, "password");
    let db = text(p, "database");
    let read = p["access"] != "write";
    let mut rows = Vec::<Value>::new();
    let mut affected = 0u64;
    if args.iter().any(|a| a.is_object() || a.is_array()) {
        return Err("Expected scalar parameters.".into());
    }
    match text(p, "driver") {
        "SQLite" => {
            use rusqlite::{
                Connection, OpenFlags,
                hooks::{AuthAction, AuthContext, Authorization},
                params_from_iter,
                types::{Value as Param, ValueRef},
            };
            let mut c = Connection::open_with_flags(
                db,
                if read {
                    OpenFlags::SQLITE_OPEN_READ_ONLY
                } else {
                    OpenFlags::SQLITE_OPEN_READ_WRITE
                },
            )?;
            c.authorizer(Some(|ctx: AuthContext<'_>| match ctx.action {
                AuthAction::Attach { .. } | AuthAction::Detach { .. } => Authorization::Deny,
                _ => Authorization::Allow,
            }))?;
            let mut stmt = c.prepare(sql)?;
            if read && !stmt.readonly() {
                return Err("Read-only profile.".into());
            }
            let params = params_from_iter(args.iter().map(|v| {
                match v {
                    Value::Bool(b) => Param::Integer((*b).into()),
                    Value::Number(n) => n
                        .as_i64()
                        .map(Param::Integer)
                        .unwrap_or_else(|| Param::Real(n.as_f64().unwrap())),
                    Value::String(s) => Param::Text(s.clone()),
                    _ => Param::Null,
                }
            }));
            let columns = stmt.column_names().map(str::to_string).collect::<Vec<_>>();
            let mut result = stmt.query(params)?;
            while let Some(row) = result.next()? {
                let mut obj = json!({});
                for (i, name) in columns.iter().enumerate() {
                    obj[name] = match row.get_ref(i)? {
                        ValueRef::Integer(n) => json!(n),
                        ValueRef::Real(n) => json!(n),
                        ValueRef::Text(s) => json!(std::str::from_utf8(s)?),
                        ValueRef::Blob(b) => json!(b),
                        _ => Value::Null,
                    };
                }
                rows.push(obj);
            }
            affected = c.changes();
        }
        "PostgreSQL" => {
            use postgres::{
                NoTls,
                types::{ToSql, Type},
            };
            let mut c = postgres::Config::new()
                .host(host)
                .port(port(5432)?)
                .user(user)
                .password(password)
                .dbname(db)
                .connect_timeout(std::time::Duration::from_secs(10))
                .connect(NoTls)?;
            let mut tx = c.build_transaction().read_only(read).start()?;
            let stmt = tx.prepare(sql)?;
            if args.len() != stmt.params().len() {
                return Err("Incorrect parameter count.".into());
            }
            let mut params = Vec::<Box<dyn ToSql + Sync>>::new();
            for (v, t) in args.iter().zip(stmt.params()) {
                let s = scalar(v);
                params.push(match *t {
                    Type::INT2 => Box::new(s.map(|s| s.parse::<i16>()).transpose()?),
                    Type::INT4 => Box::new(s.map(|s| s.parse::<i32>()).transpose()?),
                    Type::INT8 => Box::new(s.map(|s| s.parse::<i64>()).transpose()?),
                    Type::FLOAT4 => Box::new(s.map(|s| s.parse::<f32>()).transpose()?),
                    Type::FLOAT8 => Box::new(s.map(|s| s.parse::<f64>()).transpose()?),
                    Type::BOOL => Box::new(s.map(|s| s.parse::<bool>()).transpose()?),
                    _ => Box::new(s),
                });
            }
            let params = params.iter().map(|v| &**v).collect::<Vec<_>>();
            if stmt.columns().is_empty() {
                affected = tx.execute(&stmt, &params)?;
            } else {
                for row in tx.query(&stmt, &params)? {
                    let mut obj = json!({});
                    for (i, col) in row.columns().iter().enumerate() {
                        obj[col.name()] = match *col.type_() {
                            Type::INT2 => json!(row.try_get::<_, Option<i16>>(i)?),
                            Type::INT4 => json!(row.try_get::<_, Option<i32>>(i)?),
                            Type::INT8 => json!(row.try_get::<_, Option<i64>>(i)?),
                            Type::FLOAT4 => json!(row.try_get::<_, Option<f32>>(i)?),
                            Type::FLOAT8 => json!(row.try_get::<_, Option<f64>>(i)?),
                            Type::BOOL => json!(row.try_get::<_, Option<bool>>(i)?),
                            Type::BYTEA => json!(row.try_get::<_, Option<Vec<u8>>>(i)?),
                            _ => json!(row.try_get::<_, Option<String>>(i)?),
                        };
                    }
                    rows.push(obj);
                }
            }
            tx.commit()?;
        }
        "MySQL" => {
            use mysql::{Conn, OptsBuilder, Value as M, prelude::Queryable};
            let mut c = Conn::new(
                OptsBuilder::new()
                    .ip_or_hostname(Some(host))
                    .tcp_port(port(3306)?)
                    .prefer_socket(false)
                    .user(Some(user))
                    .pass(Some(password))
                    .db_name(Some(db)),
            )?;
            if read {
                c.query_drop("START TRANSACTION READ ONLY")?;
            }
            let params = args
                .iter()
                .map(|v| match v {
                    Value::Number(n) => n
                        .as_i64()
                        .map(M::Int)
                        .unwrap_or_else(|| M::Double(n.as_f64().unwrap())),
                    Value::Bool(b) => M::Int((*b).into()),
                    Value::String(s) => M::Bytes(s.as_bytes().to_vec()),
                    _ => M::NULL,
                })
                .collect::<Vec<_>>();
            let result = c.exec_iter(sql, params)?;
            affected = result.affected_rows();
            for row in result {
                let row = row?;
                let mut obj = json!({});
                for (i, col) in row.columns_ref().iter().enumerate() {
                    obj[col.name_str().as_ref()] = match &row[i] {
                        M::Int(n) => json!(n),
                        M::UInt(n) => json!(n),
                        M::Float(n) => json!(n),
                        M::Double(n) => json!(n),
                        M::NULL => Value::Null,
                        M::Bytes(b) => std::str::from_utf8(b)
                            .map(|s| json!(s))
                            .unwrap_or_else(|_| json!(b)),
                        v => json!(v.as_sql(false)),
                    };
                }
                rows.push(obj);
            }
        }
        "Oracle" => {
            let c = oracle::Connection::connect(
                user,
                password,
                format!("//{host}:{}/{db}", port(1521)?),
            )?;
            if read {
                c.execute("SET TRANSACTION READ ONLY", &[])?;
            }
            let mut stmt = c.statement(sql).build()?;
            let params = args.iter().map(scalar).collect::<Vec<_>>();
            let refs = params
                .iter()
                .map(|v| v as &dyn oracle::sql_type::ToSql)
                .collect::<Vec<_>>();
            if stmt.is_query() {
                for row in stmt.query(&refs)? {
                    let row = row?;
                    let mut obj = json!({});
                    for (i, col) in row.column_info().iter().enumerate() {
                        obj[col.name()] = json!(row.get::<_, Option<String>>(i)?);
                    }
                    rows.push(obj);
                }
            } else if !read {
                stmt.execute(&refs)?;
                affected = stmt.row_count()?;
                c.commit()?;
            } else {
                return Err("Read-only profile.".into());
            }
        }
        "Firebird" => {
            use rsfbclient::{Row, SqlType as S, prelude::*};
            let mut builder = rsfbclient::builder_pure_rust();
            builder
                .host(host)
                .port(port(3050)?)
                .db_name(db)
                .user(user)
                .pass(password);
            if read {
                builder.transaction(transaction_builder().read_only().build());
            }
            let mut c = builder.connect()?;
            let params = args
                .iter()
                .map(|v| match v {
                    Value::Number(n) => n
                        .as_i64()
                        .map(S::Integer)
                        .unwrap_or_else(|| S::Floating(n.as_f64().unwrap())),
                    Value::Bool(b) => S::Boolean(*b),
                    Value::String(s) => S::Text(s.clone()),
                    _ => S::Null,
                })
                .collect::<Vec<_>>();
            if row_query(sql) {
                let result: Vec<Row> = c.query(sql, params)?;
                for row in result {
                    let mut obj = json!({});
                    for (i, col) in row.cols.iter().enumerate() {
                        obj[col.name.as_ref()] = match &col.value {
                            S::Integer(n) => json!(n),
                            S::Boolean(b) => json!(b),
                            S::Floating(f) => json!(f),
                            S::Binary(b) => json!(b),
                            _ => json!(row.get::<Option<String>>(i)?),
                        };
                    }
                    rows.push(obj);
                }
            } else {
                affected = c.execute(sql, params)? as u64;
            }
        }
        "SQL Server" => {
            use tiberius::{AuthMethod, Config};
            let mut config = Config::new();
            config.host(host);
            config.port(port(1433)?);
            config.database(db);
            config.authentication(AuthMethod::sql_server(user, password));
            return tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()?
                .block_on(sql_server(config, read, sql, args));
        }
        _ => return Err("Expected a database profile.".into()),
    }
    Ok(json!({"rows":rows,"affected":affected}))
}
async fn sql_server(
    config: tiberius::Config,
    read: bool,
    sql: &str,
    args: &[Value],
) -> DriverResult {
    use tiberius::{Client, ColumnData as C, Query};
    use tokio_util::compat::TokioAsyncWriteCompatExt;
    let mut rows = Vec::<Value>::new();
    let mut affected = 0u64;
    let tcp = tokio::net::TcpStream::connect(config.get_addr()).await?;
    let mut c = Client::connect(config, tcp.compat_write()).await?;
    if read {
        let check = c
            .simple_query(
                "SELECT CONVERT(varchar(20), DATABASEPROPERTYEX(DB_NAME(), 'Updateability'))",
            )
            .await?
            .into_row()
            .await?;
        if check
            .and_then(|r| r.get::<&str, _>(0).map(str::to_owned))
            .as_deref()
            != Some("READ_ONLY")
        {
            return Err("Read-only profile requires a read-only SQL Server database.".into());
        }
    }
    let mut q = Query::new(sql);
    for v in args {
        match v {
            Value::Number(n) if n.is_i64() => q.bind(n.as_i64()),
            Value::Number(n) => q.bind(n.as_f64()),
            Value::Bool(b) => q.bind(*b),
            _ => q.bind(v.as_str()),
        };
    }
    if row_query(sql) {
        for row in q.query(&mut c).await?.into_first_result().await? {
            let mut obj = json!({});
            for (col, v) in row.cells() {
                obj[col.name()] = match v {
                    C::U8(n) => json!(n),
                    C::I16(n) => json!(n),
                    C::I32(n) => json!(n),
                    C::I64(n) => json!(n),
                    C::F32(n) => json!(n),
                    C::F64(n) => json!(n),
                    C::Bit(b) => json!(b),
                    C::Binary(b) => json!(b),
                    C::String(s) => json!(s),
                    C::Guid(g) => json!(g.map(|v| v.to_string())),
                    _ => json!(format!("{v:?}")),
                };
            }
            rows.push(obj);
        }
    } else {
        affected = q.execute(&mut c).await?.total();
    }
    Ok(json!({"rows":rows,"affected":affected}))
}
fn row_query(sql: &str) -> bool {
    matches!(
        sql.split_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase()
            .as_str(),
        "SELECT" | "WITH" | "EXEC" | "EXECUTE"
    )
}
fn scalar(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        _ => Some(v.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sqlite_binds_parameters_and_respects_local_permissions() {
        let file = std::env::temp_dir().join(crate::id());
        rusqlite::Connection::open(&file).unwrap();
        let mut p = json!({"database":file,"driver":"SQLite","access":"write"});
        query(
            &p,
            "create table fixture(id integer primary key, name text)",
            &[],
        )
        .unwrap();
        let name = json!("O'Reilly");
        assert_eq!(
            query(
                &p,
                "insert into fixture(name) values(?)",
                std::slice::from_ref(&name)
            )
            .unwrap()["affected"],
            1
        );
        assert!(query(&p, "attach database ':memory:' as extra", &[]).is_err());
        // SQLite rolls back the entire failed statement, preserving earlier calls.
        assert!(
            query(
                &p,
                "insert into fixture(id,name) values (2,?), (1,?)",
                &[json!("temporary"), json!("conflict")]
            )
            .is_err()
        );
        assert_eq!(
            query(&p, "select count(*) as n from fixture", &[]).unwrap()["rows"][0]["n"],
            1
        );
        p["access"] = json!("read");
        assert_eq!(
            query(&p, "select name from fixture where id=?", &[json!(1)]).unwrap()["rows"][0]["name"],
            name
        );
        assert!(query(&p, "delete from fixture", &[]).is_err());
        std::fs::remove_file(file).unwrap();
    }
}
