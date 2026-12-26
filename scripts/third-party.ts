import { readFileSync } from "node:fs";
import type { Plugin, Rolldown } from "vite";

// Tailwind and Vite inline these through CSS, so they are not bundled modules.
const styles = ["tailwindcss", "@fontsource-variable/inter"];

function licenses(bundle: Rolldown.OutputBundle) {
  const packages = new Set(styles);
  for (const output of Object.values(bundle)) {
    if (output.type !== "chunk") continue;
    for (const id of output.moduleIds) {
      const name = id.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
      if (name) packages.add(name);
    }
  }
  // A bundled package without a LICENSE file fails the build here.
  const sections = [...packages].sort().map(name => {
    const { version } = JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8"));
    return `${name} ${version}\n\n${readFileSync(`node_modules/${name}/LICENSE`, "utf8").trim()}`;
  });
  sections.push("Rust Standard Library\n\n" + readFileSync("scripts/rust-notice.txt", "utf8").trim());
  return "Third-party licenses\n\n" + sections.join(`\n\n${"=".repeat(72)}\n\n`) + "\n";
}

/** Ship the license text of every bundled package beside the app, and inside a single-file build. */
export function thirdPartyLicenses(single: boolean): Plugin {
  return {
    name: "third-party-licenses",
    apply: "build",
    generateBundle(_, bundle) {
      this.emitFile({ type: "asset", fileName: "licenses.txt", source: licenses(bundle) });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        const comment = single ? licenses(bundle!) : "Third-party licenses: licenses.txt";
        if (/--!?>/.test(comment)) throw Error("A license text would end its HTML comment");
        return html.replace("</body>", () => `</body>\n<!--\n${comment}\n-->`);
      },
    },
  };
}
