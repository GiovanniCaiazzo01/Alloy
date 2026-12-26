# Prototype: seven Studio views

Throwaway reference for [#89](https://github.com/GiovanniCaiazzo01/Alloy/issues/89), waiting for the decision in
[#90](https://github.com/GiovanniCaiazzo01/Alloy/issues/90). Nothing here ships. All data is simulated and no file is read or written.

**Question:** can three compositions carry one `primary.500` edit through all seven views?

Open `index.html` in a browser. Follow the button at the bottom right of each view:
change the color, see every variant, follow it to `/routes` and `/planner`,
compare, check contrast, approve, apply and undo.

| Composition | Views | Idea to judge |
| --- | --- | --- |
| Dotted canvas (Orbit) | Overview, Studio, Preview | The product stays large. Controls sit at the edges. |
| Branching graph (Signal) | Graph | One source branches to its consumers on a dark field, with evidence below and a live sample beside it. On a phone it becomes an indented list. |
| Compact library (Atelier) | Components | A searchable list, every RouteCard variant and a narrow inspector. |

Audit and Changes keep the RouteCard beside the evidence. Yellow marks only
Alloy itself and the current selection.

## References

The bar at the bottom changes width, appearance and motion. The address keeps
the state, so any screen can be linked. For example, add this to the address of `index.html`:

```text
#view=Graph&color=%23b4441f&look=graphite&width=narrow&focus=n5
```

| Parameter | Values |
| --- | --- |
| `view` | `Overview`, `Studio`, `Components`, `Graph`, `Preview`, `Audit`, `Changes` |
| `width` | `desktop`, `narrow` (240 px inspector), `phone` (390 px) |
| `look` | `titanium`, `graphite`, `contrast` |
| `theme` | `light`, `dark` (the product, independent from Alloy) |
| `motion` | `system`, `reduce` |
| `focus` | An element id, such as `n5` for `/planner` in Graph |

`references/` holds 25 screenshots. After `npm ci` and
`npx playwright install chromium`, regenerate and check them with:

```sh
node prototypes/seven-views/check.mjs
```

The check completes the journey by keyboard, then tests every reference for
axe violations and horizontal overflow. It skips axe inside the product sample,
where one contrast failure is there on purpose for Audit to report.

## Limits

- The three original concept files are missing, so this is a reconstruction.
- Error, offline, conflict and other failure states are not drawn.
- Geist Mono is not in the repository. The system monospace font stands in.
- Not tried with a screen reader, on a real phone, or in Firefox and Safari.
