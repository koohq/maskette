// Look at OpenRouter's model lists for what may change the default models: new models, and a default that costs
// more, has an end date or is gone. Prints what it finds; no model is called, and no key is needed.
//
// .github/workflows/model-watch.yml runs it every week with --open-issue.
//
// Usage: pnpm models:watch [--open-issue]
//   --open-issue  open a GitHub issue (with `gh`) for what no earlier issue has said
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  chatPrice,
  defaultFindings,
  defaultModels,
  type Findings,
  type ImageEndpoints,
  imagePrice,
  issueFor,
  type ListedModel,
  newChatModels,
  newImageModels,
  unreported,
} from "./model-watch/findings.ts";

const API = "https://openrouter.ai/api/v1";
// Marks the watch's own issues. Only people with access to the repository can label one, so nobody else's issue
// can pass for an earlier report.
const LABEL = "model-watch";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: options } = parseArgs({ options: { "open-issue": { type: "boolean", default: false } } });

// A failure stops the run, so that the workflow fails and GitHub says so, rather than reporting nothing new.
async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
  return response.json();
}

async function modelList(path: string): Promise<ListedModel[]> {
  const { data } = (await getJson(path)) as { data?: ListedModel[] };
  if (!Array.isArray(data) || data.length === 0) throw new Error(`GET ${path}: no models`);
  return data;
}

const readImagePrice = async (id: string) =>
  imagePrice((await getJson(`/images/models/${id}/endpoints`)) as ImageEndpoints);

const gh = (args: string[], input?: string) =>
  execFileSync("gh", args, { cwd: root, encoding: "utf8", ...(input === undefined ? {} : { input }) });

const defaults = defaultModels(readFileSync(join(root, "src-tauri/src/backend/settings/store.rs"), "utf8"));
const [chatList, imageList] = await Promise.all([modelList("/models"), modelList("/images/models")]);

const defaultImage = imageList.find(({ id }) => id === defaults.image);
let findings: Findings = {
  defaults: [
    ...defaults.chat.flatMap((id) => {
      const listed = chatList.find((model) => model.id === id);
      return defaultFindings(id, listed, listed && chatPrice(listed));
    }),
    ...defaultFindings(defaults.image, defaultImage, defaultImage && (await readImagePrice(defaults.image))),
  ],
  chat: newChatModels(chatList).map((model) => ({ model, price: chatPrice(model) })),
  image: await Promise.all(
    newImageModels(imageList).map(async (model) => ({ model, price: await readImagePrice(model.id) })),
  ),
};

if (options["open-issue"]) {
  const earlier = gh(["issue", "list", "--label", LABEL, "--state", "all", "--limit", "1000", "--json", "body"]);
  findings = unreported(
    findings,
    (JSON.parse(earlier) as { body: string }[]).map(({ body }) => body),
  );
}

console.log(`Read ${chatList.length} chat models and ${imageList.length} image models.`);
const issue = issueFor(findings);
if (!issue) {
  console.log("Nothing new.");
} else {
  console.log(`\n${issue.title}\n\n${issue.body}`);
  if (options["open-issue"]) {
    gh([
      "label",
      "create",
      LABEL,
      "--force",
      "--color",
      "c5def5",
      "--description",
      "Weekly look at OpenRouter's models",
    ]);
    // Assigned to the owner, so that GitHub notifies them.
    const owner = process.env["GITHUB_REPOSITORY_OWNER"];
    const args = ["issue", "create", "--title", issue.title, "--label", LABEL, "--body-file", "-"];
    console.log(gh([...args, ...(owner ? ["--assignee", owner] : [])], issue.body).trim());
  }
}
