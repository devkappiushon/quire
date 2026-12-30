import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./shared.ts";
import { CURATED, IMPORTED, type Imported } from "./sources.ts";

export const NOTICES = "THIRD_PARTY_NOTICES.md";
export const LICENSES = "scripts/catalog/licenses";

export type Notice = { id: string; name: string; repo: string; license: string; text: string; custom: boolean };

function licenseText(root: string, name: string) {
  const file = `${LICENSES}/${name}.txt`;
  if (!existsSync(join(root, file)))
    throw new Error(`No licence text for ${name}. Save the LICENSE file of its repository as ${file}.`);
  return readFileSync(join(root, file), "utf8").trim();
}

export function readNotices(root: string): Notice[] {
  const file = join(root, IMPORTED);
  const imported: Imported[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  return [...CURATED, ...imported].map(({ id, name, repo, license }) => ({
    id,
    name,
    repo,
    license,
    text: licenseText(root, id),
    custom: existsSync(join(root, "stage/custom", id)),
  }));
}

const row = (n: Notice) =>
  `| [${n.name}](https://github.com/${n.repo}) components, built for live demos | \`public/stage/${n.id}/\`${
    n.custom ? `, \`stage/custom/${n.id}/\` (demos written or patched for Quire)` : ""
  } | ${n.license} |`;

const section = (name: string, text: string) => `## ${name}\n\n\`\`\`text\n${text}\n\`\`\``;

const ANIMATE_UI = `Animate UI's licence allows its components to be used and distributed as part of an application, website or
product, and forbids selling or redistributing them in their original form. The builds in \`public/stage/animate-ui/\`
exist to show each component running inside Quire's gallery, and the maintainers have been asked to confirm this
use in a GitHub issue.`;

export function renderNotices(libraries: Notice[]) {
  const intro = `# Third-party notices

Quire's own code is under the [MIT licence](LICENSE). The repository also carries work by others, listed here with
their licences. \`bun run notices\` writes this file from the libraries in \`scripts/catalog/sources.ts\` and
\`scripts/catalog/imported.json\` and the licence texts in \`${LICENSES}/\`. A unit test fails when the
file and its sources differ.

| What | Where in this repo | Licence |
| --- | --- | --- |
${libraries.map(row).join("\n")}
| [shadcn/ui](https://github.com/shadcn-ui/ui) tooltip, restyled | \`components/ui/\` | MIT |
| npm packages bundled into the stage builds (React, Motion, Radix and the others in \`stage/template/package.json\` and each library's demo dependencies) | \`public/stage/\` | each package's own licence, MIT for most |

The catalog in \`lib/catalog/data.json\` holds names, descriptions and links read from each library's public registry;
the component source itself is fetched from the library when an agent asks for it and is not stored here. The
recorded previews of the components are served from Vercel Blob and are not in this repository.`;
  return [
    intro,
    ...(libraries.some((n) => n.id === "animate-ui") ? [ANIMATE_UI] : []),
    ...libraries.map((n) => section(n.name, n.text)),
    section("shadcn/ui", licenseText(ROOT, "shadcn-ui")),
  ]
    .join("\n\n")
    .concat("\n");
}

export const writeNotices = (root: string) => writeFileSync(join(root, NOTICES), renderNotices(readNotices(root)));
