//! Path patterns for workspace members, ignore files and overrides.

/// Match one path segment with `*`, `?` and `[...]`, case-sensitively.
pub fn segment(name: &str, pattern: &str) -> bool {
    let name: Vec<char> = name.chars().collect();
    let pattern: Vec<char> = pattern.chars().collect();
    let (mut n, mut p) = (0, 0);
    // Where to continue when the text after the last `*` does not match.
    let mut retry = None;
    loop {
        if pattern.get(p) == Some(&'*') {
            p += 1;
            retry = Some((n, p));
            continue;
        }
        if n == name.len() {
            return p == pattern.len();
        }
        if let Some(next) = single(name[n], &pattern, p) {
            (n, p) = (n + 1, next);
            continue;
        }
        let Some((start, after)) = retry else {
            return false;
        };
        retry = Some((start + 1, after));
        (n, p) = (start + 1, after);
    }
}

/// Match one character and return the position after its pattern.
fn single(c: char, pattern: &[char], p: usize) -> Option<usize> {
    match pattern.get(p)? {
        '?' => Some(p + 1),
        '[' => {
            let mut start = p + 1;
            let negated = pattern.get(start) == Some(&'!');
            start += usize::from(negated);
            // A `]` directly after the bracket belongs to the set.
            let end = (start + 1..pattern.len()).find(|i| pattern[*i] == ']');
            let Some(end) = end else {
                return (c == '[').then_some(p + 1);
            };
            let set = &pattern[start..end];
            let mut found = false;
            let mut i = 0;
            while i < set.len() {
                if i + 2 < set.len() && set[i + 1] == '-' {
                    found |= (set[i]..=set[i + 2]).contains(&c);
                    i += 3;
                } else {
                    found |= set[i] == c;
                    i += 1;
                }
            }
            (found != negated).then_some(end + 1)
        }
        literal => (*literal == c).then_some(p + 1),
    }
}

/// Match whole path segments. `**` can stand for zero or more of them. With
/// `prefix`, also accept a folder that could contain a match.
pub fn path(parts: &[&str], pattern: &str, prefix: bool) -> bool {
    let tokens: Vec<_> = pattern.trim_matches('/').split('/').collect();
    let mut states = vec![false; tokens.len() + 1];
    states[0] = true;
    let mut parts = parts.iter();
    loop {
        for (i, token) in tokens.iter().enumerate() {
            if states[i] && *token == "**" {
                states[i + 1] = true;
            }
        }
        let Some(part) = parts.next() else {
            let open = states[..tokens.len()].contains(&true);
            return states[tokens.len()] || (prefix && open);
        };
        let mut next = vec![false; tokens.len() + 1];
        for (i, token) in tokens.iter().enumerate() {
            if states[i] && *token == "**" {
                next[i] = true;
            } else if states[i] && segment(part, token) {
                next[i + 1] = true;
            }
        }
        states = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segments_follow_shell_patterns() {
        for (name, pattern, expected) in [
            ("Button.stories.tsx", "*.stories.tsx", true),
            (".env", "*", true),
            ("aXbXc", "a*b*c", true),
            ("abcabd", "*abd", true),
            ("abc", "a?", false),
            ("b1", "[a-c][!2-9]", true),
            ("]", "[]]", true),
            ("a-", "a[x-]", true),
            ("[x", "[x", true),
            ("店", "?", true),
            ("A", "a", false),
        ] {
            assert_eq!(segment(name, pattern), expected, "{name} {pattern}");
        }
    }

    #[test]
    fn stars_cross_folders_only_when_doubled() {
        for (name, pattern, prefix, expected) in [
            ("packages/ui", "packages/*", false, true),
            ("packages/ui/src", "packages/*", false, false),
            ("packages/ui/src", "packages/**", false, true),
            ("packages", "packages/**", false, true),
            ("a/x/y/b", "a/**/b", false, true),
            ("a/b", "/a/**/b/", false, true),
            ("packages", "packages/*/web", true, true),
            ("other", "packages/*", true, false),
        ] {
            let parts: Vec<_> = name.split('/').collect();
            assert_eq!(path(&parts, pattern, prefix), expected, "{name} {pattern}");
        }
    }
}
