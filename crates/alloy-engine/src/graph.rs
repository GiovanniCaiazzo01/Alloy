//! Follow dependency edges from one node to everything it affects, or back to
//! everything it depends on.
use alloc::{
    collections::{BTreeMap, BTreeSet},
    vec,
    vec::Vec,
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Direction {
    /// From a dependency to its consumers.
    Forward,
    /// From a consumer to its dependencies.
    Reverse,
}

/// Edges are positions in the list given to [`trace`]. Paths and cycles are
/// lists of positions in `edges`.
#[derive(Debug, Default, PartialEq)]
pub struct Trace<'a> {
    /// Every node that can be reached, nearest first, without the start.
    pub reached: Vec<&'a str>,
    pub edges: Vec<usize>,
    /// Every distinct path that ends at a node without further edges.
    pub paths: Vec<Vec<usize>>,
    /// Paths that end by returning to one of their own nodes.
    pub cycles: Vec<Vec<usize>>,
    /// Some paths are missing because there are too many. `reached` and
    /// `edges` are always complete.
    pub limited: bool,
}

/// Trace `(dependency, consumer)` edges from one node.
pub fn trace<'a>(edges: &[(&'a str, &'a str)], start: &'a str, direction: Direction) -> Trace<'a> {
    let ends = |index: usize| match direction {
        Direction::Forward => edges[index],
        Direction::Reverse => (edges[index].1, edges[index].0),
    };
    let mut adjacent: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for index in 0..edges.len() {
        adjacent.entry(ends(index).0).or_default().push(index);
    }
    let mut reached = vec![start];
    let mut seen = BTreeSet::from([start]);
    let mut next = 0;
    while let Some(id) = reached.get(next).copied() {
        next += 1;
        for edge in adjacent.get(id).into_iter().flatten() {
            let to = ends(*edge).1;
            if seen.insert(to) {
                reached.push(to);
            }
        }
    }
    let mut result = Trace {
        edges: (0..edges.len())
            .filter(|index| seen.contains(ends(*index).0))
            .collect(),
        ..Trace::default()
    };
    let positions: BTreeMap<_, _> = result.edges.iter().zip(0..).collect();

    // A chain of diamonds has exponentially many paths, so stop at a limit.
    // Only the current ancestry makes an edge a cycle.
    let mut budget: usize = 100_000;
    let mut path = Vec::new();
    let mut active = BTreeSet::from([start]);
    let mut stack = vec![(start, 0)];
    while let Some((id, index)) = stack.last_mut() {
        let edges = adjacent.get(id);
        if edges.is_none() && !path.is_empty() {
            result.paths.push(path.clone());
        }
        let Some(edge) = edges.and_then(|edges| edges.get(*index)) else {
            active.remove(id);
            stack.pop();
            path.pop();
            continue;
        };
        *index += 1;
        let to = ends(*edge).1;
        let cycle = active.contains(to);
        let last = cycle || !adjacent.contains_key(to);
        let Some(rest) = budget.checked_sub(1 + if last { path.len() } else { 0 }) else {
            result.limited = true;
            break;
        };
        budget = rest;
        path.push(positions[edge]);
        if cycle {
            result.cycles.push(path.clone());
            path.pop();
        } else {
            active.insert(to);
            stack.push((to, 0));
        }
    }
    reached.remove(0);
    result.reached = reached;
    result
}
