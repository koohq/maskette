import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  chatPrice,
  defaultFindings,
  defaultModels,
  type Findings,
  imagePrice,
  issueFor,
  type ListedModel,
  newChatModels,
  newImageModels,
  REVIEWED_PRICES,
  unreported,
} from "./findings.ts";

const at = (date: string) => Date.parse(`${date}T12:00:00Z`) / 1000;

const chatModel = (id: string, changes: Partial<ListedModel> = {}): ListedModel => ({
  id,
  created: at("2027-01-05"),
  expiration_date: null,
  architecture: { input_modalities: ["text", "image"] },
  supported_parameters: ["tools", "reasoning"],
  pricing: { prompt: "0.000002", completion: "0.000006" },
  endpoints: ["/api/v1/chat/completions"],
  ...changes,
});

const ids = (models: ListedModel[]) => models.map(({ id }) => id);

const FLASH = "google/gemini-3.8-flash";
const flashPrice = REVIEWED_PRICES[FLASH]!;
const nothing: Findings = { defaults: [], chat: [], image: [] };

describe("defaultModels", () => {
  it("reads the defaults of the app, and each has a reviewed price", () => {
    const store = readFileSync(new URL("../../src-tauri/src/backend/settings/store.rs", import.meta.url), "utf8");
    const { chat, image } = defaultModels(store);
    assert.ok(chat.length > 0);
    for (const id of [...chat, image]) assert.ok(REVIEWED_PRICES[id], `${id} needs a price in REVIEWED_PRICES`);
  });

  it("includes an analysis model of its own, also over several lines", () => {
    const store = `
      text("agent_llm_model", "a/chat"),
      text(
          "analysis_llm_model",
          "b/analysis",
      ),
      text("openrouter_image_model", "c/image"),`;
    assert.deepEqual(defaultModels(store), { chat: ["a/chat", "b/analysis"], image: "c/image" });
  });

  it("stops when a default cannot be found", () => {
    assert.throws(() => defaultModels('text("agent_llm_model", "a/chat")'), /analysis_llm_model/);
  });
});

describe("prices", () => {
  it("are per million tokens, without float noise", () => {
    const model = chatModel("a/b", { pricing: { prompt: "0.0000003", completion: "0.00000825" } });
    assert.deepEqual(chatPrice(model), { unit: "token", input: 0.3, output: 8.25 });
  });

  it("are unknown for routers and models that list none", () => {
    assert.equal(chatPrice(chatModel("a/b", { pricing: { prompt: "-1", completion: "-1" } })), undefined);
    assert.equal(chatPrice(chatModel("a/b", { pricing: undefined })), undefined);
  });

  it("of image models are the output of the first endpoint, per token or per image", () => {
    const body = (unit: string, cost_usd: number) => ({
      endpoints: [
        {
          pricing: [
            { billable: "input_text", unit: "token", cost_usd: 0.000005 },
            { billable: "output_image", unit, cost_usd },
          ],
        },
      ],
    });
    assert.deepEqual(imagePrice(body("token", 0.00003)), { unit: "token", output: 30 });
    assert.deepEqual(imagePrice(body("image", 0.04)), { unit: "image", output: 0.04 });
    assert.equal(imagePrice({ endpoints: [] }), undefined);
  });
});

describe("new models", () => {
  it("are chat models that call tools, listed since the watch began", () => {
    const models = [
      chatModel("x-ai/grok-5"),
      chatModel("a/text-only", { architecture: { input_modalities: ["text"] } }),
      chatModel("a/old", { created: at("2026-12-31") }),
      chatModel("a/no-tools", { supported_parameters: ["reasoning"] }),
      chatModel("a/no-chat", { endpoints: ["/api/v1/responses"] }),
    ];
    assert.deepEqual(ids(newChatModels(models)), ["x-ai/grok-5", "a/text-only"]);
  });

  it("leave out variants, aliases and ids that are not plain", () => {
    const models = ["a/b:batch", "a/b:free", "~a/b-latest", "a/b` @someone", "a/b"].map((id) => chatModel(id));
    assert.deepEqual(ids(newChatModels(models)), ["a/b"]);
  });

  it("are image models that take reference images", () => {
    const models = [
      chatModel("a/edits", { supported_parameters: { input_references: { min: 0, max: 4 } } }),
      chatModel("a/draws", { supported_parameters: { size: {} } }),
    ];
    assert.deepEqual(ids(newImageModels(models)), ["a/edits"]);
  });
});

describe("defaultFindings", () => {
  it("says nothing while the price is the reviewed one or lower", () => {
    assert.deepEqual(defaultFindings(FLASH, chatModel(FLASH), flashPrice), []);
    assert.deepEqual(defaultFindings(FLASH, chatModel(FLASH), { unit: "token", input: 0.1, output: 0.2 }), []);
  });

  it("says when the price rose, for the input or the output alone", () => {
    const rise = defaultFindings(FLASH, chatModel(FLASH), { ...flashPrice, output: 99 });
    assert.equal(rise.length, 1);
    assert.match(
      rise[0]!,
      /^The price of `google\/gemini-3\.8-flash` rose from \$.+ to \$.+ \$99 out per 1M tokens\.$/,
    );
    assert.equal(defaultFindings(FLASH, chatModel(FLASH), { ...flashPrice, input: 99 }).length, 1);
  });

  it("says when the price is gone or counted another way", () => {
    assert.match(defaultFindings(FLASH, chatModel(FLASH), undefined)[0]!, /changed from .+ to not listed\.$/);
    assert.match(defaultFindings(FLASH, chatModel(FLASH), { unit: "image", output: 0.01 })[0]!, /\$0\.01 per image\.$/);
  });

  it("says when the model is to be removed or gone", () => {
    const ending = chatModel(FLASH, { expiration_date: "2027-06-01" });
    assert.deepEqual(defaultFindings(FLASH, ending, flashPrice), [`\`${FLASH}\` will be removed on 2027-06-01.`]);
    assert.deepEqual(defaultFindings(FLASH, undefined, undefined), [`\`${FLASH}\` is no longer listed.`]);
  });
});

describe("issueFor", () => {
  const price = { unit: "token", input: 2, output: 6 } as const;
  const findings: Findings = {
    defaults: [`\`${FLASH}\` will be removed on 2027-06-01.`],
    chat: [{ model: chatModel("x-ai/grok-5"), price }],
    image: [{ model: chatModel("a/edits"), price: { unit: "image", output: 0.04 } }],
  };

  it("is nothing when there is nothing to say", () => {
    assert.equal(issueFor(nothing), undefined);
  });

  it("lists what was found", () => {
    const issue = issueFor(findings)!;
    assert.equal(issue.title, "Model watch: a default model needs a look, 2 new models");
    assert.ok(issue.body.includes(`- \`${FLASH}\` will be removed on 2027-06-01.`));
    assert.ok(issue.body.includes("| `x-ai/grok-5` | yes | $2 in, $6 out per 1M tokens | 2027-01-05 |"));
    assert.ok(issue.body.includes("| `a/edits` | $0.04 per image | 2027-01-05 |"));
  });

  it("does not repeat what an earlier issue said, and still says what is new", () => {
    const earlier = [issueFor(findings)!.body];
    assert.deepEqual(unreported(findings, earlier), nothing);

    const later: Findings = {
      // A new date is news; a new price of a model already listed is not.
      defaults: [`\`${FLASH}\` will be removed on 2027-07-01.`],
      chat: [
        { model: chatModel("x-ai/grok-5"), price: { ...price, output: 7 } },
        { model: chatModel("x-ai/grok-5-fast"), price },
      ],
      image: [],
    };
    const left = unreported(later, earlier);
    assert.deepEqual(left.defaults, later.defaults);
    assert.deepEqual(ids(left.chat.map(({ model }) => model)), ["x-ai/grok-5-fast"]);
  });
});
