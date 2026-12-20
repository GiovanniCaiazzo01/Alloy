//! One isolated snapshot per request. Tool arguments are never file paths.
use alloy_engine::{parse_json, JsonNode as Json};
use std::io::{self, Read};
use std::path::PathBuf;

mod context;
use context::Workspace;

const TOOLS: [(&str, &str); 7] = [
    (
        "project_summary",
        "Count indexed packages, components, rules and tokens.",
    ),
    (
        "design_rules",
        "List observed CSS declarations with selectors and source ranges.",
    ),
    (
        "tokens",
        "List CSS token definitions and their source ranges.",
    ),
    (
        "find_components",
        "Rank components by name and matching prop or token. Copy the id for inspection.",
    ),
    (
        "inspect_component",
        "List component facts including props, coverage and tokens by component id.",
    ),
    (
        "references",
        "Follow dependencies of an id back to component and token sources.",
    ),
    ("impact", "Follow an id to affected consumers and routes."),
];

const PAGE_SCHEMA: &str = concat!(
    r#"{"type":"object","additionalProperties":false,"required":["version","items","total","nextOffset"],"#,
    r#""properties":{"version":{"type":"integer","const":1},"items":{"type":"array","maxItems":50,"items":{"type":"object"}},"#,
    r#""total":{"type":"integer","minimum":0},"nextOffset":{"type":["integer","null"],"minimum":0}}}"#
);

fn list() -> String {
    let tools = TOOLS.map(|(name, description)| {
        let mut properties = vec![
            r#""offset":{"type":"integer","minimum":0,"default":0}"#,
            r#""limit":{"type":"integer","minimum":1,"maximum":50,"default":20}"#,
        ];
        let required = match name {
            "find_components" => {
                properties.extend([
                    r#""query":{"type":"string","maxLength":256}"#,
                    r#""prop":{"type":"string","maxLength":256}"#,
                    r#""token":{"type":"string","maxLength":256}"#,
                ]);
                "[]"
            }
            "inspect_component" | "references" | "impact" => {
                properties.push(r#""id":{"type":"string","minLength":1,"maxLength":8192}"#);
                r#"["id"]"#
            }
            _ => "[]",
        };
        let properties = properties.join(",");
        format!(r#"{{"name":"{name}","description":"{description}","annotations":{{"readOnlyHint":true,"openWorldHint":false}},"outputSchema":{PAGE_SCHEMA},"inputSchema":{{"type":"object","properties":{{{properties}}},"required":{required},"additionalProperties":false}}}}"#)
    });
    format!(r#"{{"tools":[{}]}}"#, tools.join(","))
}

fn field<'a>(node: &'a Json, key: &str) -> Option<&'a str> {
    node.find(key)?.text().ok()
}

fn error(id: &str, code: i32, message: &str) -> String {
    format!(r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":{code},"message":"{message}"}}}}"#)
}

fn dispatch(request: &Json, workspace: &Workspace) -> Option<String> {
    let method = field(request, "method");
    if field(request, "jsonrpc") != Some("2.0") || method.is_none() {
        return Some(error("null", -32600, "Invalid request"));
    }
    let id = &request.find("id")?.raw;
    if !id.starts_with('"') && id.parse::<i64>().is_err() {
        return Some(error("null", -32600, "Invalid id"));
    }
    let result = match method.unwrap() {
        "initialize" => {
            let version = request
                .find("params")
                .and_then(|p| field(p, "protocolVersion"))
                .filter(|v| {
                    matches!(
                        *v,
                        "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25"
                    )
                })
                .unwrap_or("2025-11-25");
            format!(
                r#"{{"protocolVersion":"{version}","capabilities":{{"tools":{{}}}},"serverInfo":{{"name":"alloy-studio","version":"{}"}}}}"#,
                env!("CARGO_PKG_VERSION")
            )
        }
        "ping" => "{}".into(),
        "tools/list" => list(),
        "tools/call" => match request
            .find("params")
            .and_then(|params| workspace.call(params))
        {
            Some(result) => result,
            None => return Some(error(id, -32602, "Invalid tool or arguments")),
        },
        _ => return Some(error(id, -32601, "Method not found")),
    };
    Some(format!(
        r#"{{"jsonrpc":"2.0","id":{id},"result":{result}}}"#
    ))
}

pub fn respond(root: PathBuf) -> io::Result<()> {
    if root.is_symlink() || !root.is_dir() {
        return Err(io::Error::other("expected a workspace directory"));
    }
    let workspace = Workspace::new(root.canonicalize()?);
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let reply = match parse_json(&input, 0) {
        Ok(request) => dispatch(&request, &workspace),
        Err(_) => Some(error("null", -32700, "Parse error")),
    };
    if let Some(reply) = reply {
        println!("{reply}");
    }
    Ok(())
}
