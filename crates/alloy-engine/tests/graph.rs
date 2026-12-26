use alloy_engine::graph::{trace, Direction::*};

const ROUTES: [(&str, &str); 7] = [
    ("token:blue", "context:light:ink"),
    ("token:blue", "context:dark:ink"),
    ("context:light:ink", "--ink"),
    ("context:dark:ink", "--ink"),
    ("--ink", "Layout"),
    ("Layout", "route:/cart"),
    ("Layout", "route:/pay"),
];

#[test]
fn a_primitive_reaches_both_routes_once_through_each_theme() {
    let mut edges = ROUTES.to_vec();
    edges.push(("--muted", "route:/help"));
    let forward = trace(&edges, "token:blue", Forward);
    assert_eq!(
        forward.reached,
        [
            "context:light:ink",
            "context:dark:ink",
            "--ink",
            "Layout",
            "route:/cart",
            "route:/pay"
        ]
    );
    assert_eq!(forward.edges, [0, 1, 2, 3, 4, 5, 6]);
    assert_eq!(
        forward.paths,
        [[0, 2, 4, 5], [0, 2, 4, 6], [1, 3, 4, 5], [1, 3, 4, 6]]
    );
    let reverse = trace(&edges, "route:/pay", Reverse);
    assert_eq!(reverse.reached.last(), Some(&"token:blue"));
    assert_eq!(reverse.edges, [0, 1, 2, 3, 4, 6]);
    assert_eq!(reverse.paths, [[5, 4, 2, 0], [5, 4, 3, 1]]);
}

#[test]
fn cycles_end_without_hiding_other_paths() {
    let edges = [("a", "b"), ("b", "a"), ("b", "page"), ("b", "b")];
    let result = trace(&edges, "a", Forward);
    assert_eq!(result.cycles, [vec![0, 1], vec![0, 3]]);
    assert_eq!(result.paths, [[0, 2]]);
    assert_eq!(trace(&edges, "unknown", Reverse).reached, [""; 0]);
}

#[test]
fn many_diamonds_keep_the_reachable_graph_complete() {
    let names: Vec<_> = (0..=60).map(|i| format!("n{i}")).collect();
    let mut edges = Vec::new();
    for i in (0..60).step_by(3) {
        let last = names.get(i + 3).unwrap_or(&names[60]);
        for middle in [i + 1, i + 2] {
            edges.push((&*names[i], &*names[middle]));
            edges.push((&*names[middle], &**last));
        }
    }
    let result = trace(&edges, "n0", Forward);
    assert!(result.limited);
    assert_eq!(result.reached.len(), 60);
    assert_eq!(result.edges.len(), 80);
}
