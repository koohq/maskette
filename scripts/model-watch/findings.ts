// What the weekly look at OpenRouter's model lists finds, and the issue that says so. Reading the lists and
// opening the issue are in ../model-watch.ts.

// Models listed before the watch began are not news.
export const WATCH_SINCE = "2027-01-01";

// US dollars, per million tokens unless `unit` is "image". Image models list only the output.
export interface Price {
  unit: "token" | "image";
  input?: number | undefined;
  output: number;
}

// The listed prices of the default models when they were last looked at. A rise above these is reported once;
// write the new price here when it is accepted.
export const REVIEWED_PRICES: Readonly<Record<string, Price>> = {
  "google/gemini-3.8-flash": { unit: "token", input: 1.65, output: 8.25 },
  "openai/gpt-image-2.6-sunburst": { unit: "token", output: 30 },
};

export interface ListedModel {
  id: string;
  created?: number | undefined;
  expiration_date?: string | null | undefined;
  architecture?: { input_modalities?: string[] | undefined } | undefined;
  // A list of names for chat models, an object by name for image models.
  supported_parameters?: string[] | Record<string, unknown> | undefined;
  pricing?: { prompt?: string | undefined; completion?: string | undefined } | undefined;
  endpoints?: string[] | undefined;
}

export interface ImageEndpoints {
  endpoints?: { pricing?: { billable: string; unit: string; cost_usd: number }[] | undefined }[] | undefined;
}

export interface Defaults {
  // The analysis uses the chat's model unless it has a default of its own.
  chat: string[];
  image: string;
}

// The default models, from the settings store of the app (src-tauri/src/backend/settings/store.rs).
export function defaultModels(storeSource: string): Defaults {
  const read = (field: string): string => {
    const value = new RegExp(`text\\(\\s*"${field}",\\s*"([^"]*)"`).exec(storeSource)?.[1];
    if (value === undefined) throw new Error(`no default for ${field} in the settings store`);
    return value;
  };
  const chat = [read("agent_llm_model"), read("analysis_llm_model")].filter((id) => id !== "");
  return { chat: [...new Set(chat)], image: read("openrouter_image_model") };
}

// Four decimal places, as on the settings page: no float noise.
const round = (price: number) => Math.round(price * 10_000) / 10_000;

export function chatPrice(model: ListedModel): Price | undefined {
  const input = Number(model.pricing?.prompt ?? Number.NaN);
  const output = Number(model.pricing?.completion ?? Number.NaN);
  // Routers list -1: the price depends on the model they pick.
  if (!(input >= 0 && output >= 0)) return undefined;
  return { unit: "token", input: round(input * 1_000_000), output: round(output * 1_000_000) };
}

// The price of the first endpoint, the provider OpenRouter tries first.
export function imagePrice(body: ImageEndpoints): Price | undefined {
  const output = body.endpoints?.[0]?.pricing?.find((entry) => entry.billable === "output_image");
  if (output?.unit === "image") return { unit: "image", output: round(output.cost_usd) };
  if (output?.unit === "token") return { unit: "token", output: round(output.cost_usd * 1_000_000) };
  return undefined;
}

// A plain `vendor/model`. This leaves out variants of a listed model (`:batch`, `:free`) and the `~…-latest`
// aliases, and keeps anything else a list might hold out of the issue.
const isPlainId = (id: string) => /^[a-z0-9][\w.-]*\/[\w.-]+$/i.test(id);

const isNews = (model: ListedModel) =>
  isPlainId(model.id) && (model.created ?? 0) * 1000 >= Date.parse(`${WATCH_SINCE}T00:00:00Z`);

// The chat models the settings page would offer for the chat: they call tools and take chat completions.
export function newChatModels(models: ListedModel[]): ListedModel[] {
  return models.filter(
    (model) =>
      isNews(model) &&
      Array.isArray(model.supported_parameters) &&
      model.supported_parameters.includes("tools") &&
      (model.endpoints?.some((path) => path.endsWith("/chat/completions")) ?? true),
  );
}

// The image models the settings page would offer: they take reference images.
export function newImageModels(models: ListedModel[]): ListedModel[] {
  return models.filter((model) => isNews(model) && "input_references" in (model.supported_parameters ?? {}));
}

export function priceText(price: Price | undefined): string {
  if (!price) return "not listed";
  if (price.unit === "image") return `$${price.output} per image`;
  const output = `$${price.output} out`;
  return `${price.input === undefined ? "" : `$${price.input} in, `}${output} per 1M tokens`;
}

// What needs a look about a default model, one line each: it is gone, it has an end date, it costs more.
export function defaultFindings(id: string, listed: ListedModel | undefined, price: Price | undefined): string[] {
  if (!listed) return [`\`${id}\` is no longer listed.`];
  const reviewed = REVIEWED_PRICES[id];
  if (!reviewed) throw new Error(`${id} has no price in REVIEWED_PRICES`);
  const lines: string[] = [];
  if (listed.expiration_date) lines.push(`\`${id}\` will be removed on ${listed.expiration_date}.`);
  const changed = `from ${priceText(reviewed)} to ${priceText(price)}`;
  if (!price || price.unit !== reviewed.unit) {
    lines.push(`The price of \`${id}\` changed ${changed}.`);
  } else if (price.output > reviewed.output || (price.input ?? 0) > (reviewed.input ?? 0)) {
    lines.push(`The price of \`${id}\` rose ${changed}.`);
  }
  return lines;
}

export interface NewModel {
  model: ListedModel;
  price: Price | undefined;
}

export interface Findings {
  defaults: string[];
  chat: NewModel[];
  image: NewModel[];
}

// Leaves out what an earlier issue already said, open or closed.
export function unreported(findings: Findings, earlierBodies: string[]): Findings {
  const said = (text: string) => earlierBodies.some((body) => body.includes(text));
  const isNew = ({ model }: NewModel) => !said(`| \`${model.id}\` |`);
  return {
    defaults: findings.defaults.filter((line) => !said(line)),
    chat: findings.chat.filter(isNew),
    image: findings.image.filter(isNew),
  };
}

const listedOn = (model: ListedModel) => new Date((model.created ?? 0) * 1000).toISOString().slice(0, 10);

// The issue for these findings, or nothing when there is nothing to say.
export function issueFor({ defaults, chat, image }: Findings): { title: string; body: string } | undefined {
  const models = chat.length + image.length;
  const parts = [
    ...(defaults.length > 0 ? ["a default model needs a look"] : []),
    ...(models > 0 ? [`${models} new ${models === 1 ? "model" : "models"}`] : []),
  ];
  if (parts.length === 0) return undefined;

  const sections: string[] = [];
  if (defaults.length > 0) {
    sections.push(
      `## Default models\n\n${defaults.map((line) => `- ${line}`).join("\n")}\n\n` +
        "If a new price is fine, write it to `REVIEWED_PRICES` in `scripts/model-watch/findings.ts`.",
    );
  }
  if (chat.length > 0) {
    const rows = chat.map(({ model, price }) => {
      const images = model.architecture?.input_modalities?.includes("image") ? "yes" : "no";
      return `| \`${model.id}\` | ${images} | ${priceText(price)} | ${listedOn(model)} |`;
    });
    sections.push(
      "## New chat models\n\nThe analysis needs a model that takes images.\n\n" +
        `| Model | Takes images | Price | Listed |\n| --- | --- | --- | --- |\n${rows.join("\n")}`,
    );
  }
  if (image.length > 0) {
    const rows = image.map(({ model, price }) => `| \`${model.id}\` | ${priceText(price)} | ${listedOn(model)} |`);
    sections.push(`## New image models\n\n| Model | Price | Listed |\n| --- | --- | --- |\n${rows.join("\n")}`);
  }
  sections.push("Found on OpenRouter by `.github/workflows/model-watch.yml`. Nothing was tried or changed.");
  return { title: `Model watch: ${parts.join(", ")}`, body: `${sections.join("\n\n")}\n` };
}
