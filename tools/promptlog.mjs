#!/usr/bin/env node
// Debug log of every prompt sent to the villagers' model and every reply, one file per villager.
// A small proxy: point the game's model URL at it, and it forwards to llama-server,
// appending each exchange to <dir>/<villager>.log (the game tags each request with who asked).
// A new village (the request that invents its founders) clears the logs of the previous one.
// A picture sent with a prompt is saved as <dir>/<villager>.png (the latest one) and noted in the log.
//
// Usage: node tools/promptlog.mjs [listenPort=8081] [target=http://127.0.0.1:8080] [dir=prompt-logs]
// Then in the game's model settings, set the URL to http://127.0.0.1:8081
import http from "node:http";
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const port = Number(process.argv[2] ?? 8081);
const target = (process.argv[3] ?? "http://127.0.0.1:8080").replace(/\/$/, "");
const dir = process.argv[4] ?? "prompt-logs";
mkdirSync(dir, { recursive: true });
let n = 0;
/** Who the last logged request was from: a run of founder requests is one new village. */
let lastWho = "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

/** Start afresh: remove every log from the previous village. */
function clearLogs() {
  for (const f of readdirSync(dir)) if (f.endsWith(".log") || f.endsWith(".png")) rmSync(join(dir, f));
  console.log(`${new Date().toISOString()} New village: cleared ${dir}/`);
}

const safeName = (who) => (who || "_unknown").replace(/[^A-Za-z0-9_-]/g, "_");

function log(who, text) {
  appendFileSync(join(dir, `${safeName(who)}.log`), text);
}

/** A message's text; pictures are saved to <who>.png and shown as a note. */
function messageText(who, content) {
  if (typeof content === "string") return content;
  return (content ?? [])
    .map((p) => {
      if (p.type === "text") return p.text;
      const url = p.image_url?.url ?? "";
      const png = /^data:image\/png;base64,/.test(url);
      if (png) writeFileSync(join(dir, `${safeName(who)}.png`), Buffer.from(url.split(",")[1], "base64"));
      return `[picture${png ? `: saved as ${safeName(who)}.png` : ""}]`;
    })
    .join("\n");
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const id = ++n;
    const started = new Date();
    let out, reply;
    try {
      out = await fetch(target + req.url, {
        method: req.method,
        headers: { "Content-Type": req.headers["content-type"] ?? "application/json" },
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });
      reply = Buffer.from(await out.arrayBuffer()); // fails too if the server stops part-way through
    } catch (e) {
      log("_errors", `\n===== #${id} ${started.toISOString()} ${req.url} FAILED: ${e.message}\n`);
      return res.writeHead(502, cors).end(String(e.message));
    }
    res.writeHead(out.status, { ...cors, "Content-Type": out.headers.get("content-type") ?? "application/json" }).end(reply);

    if (!req.url.includes("/chat/completions")) return;
    const ms = Date.now() - started.getTime();
    let messages = [];
    let tag = "";
    let content = reply.toString();
    let reasoning = "";
    try {
      const sent = JSON.parse(body.toString());
      messages = sent.messages ?? [];
      tag = sent.user ?? "";
    } catch {}
    const [who, kind = "request"] = tag.split("|");
    try {
      const data = JSON.parse(content);
      const msg = data.choices?.[0]?.message;
      reasoning = msg?.reasoning_content ?? "";
      content = msg?.content ?? content;
      // Thinking pre-filled by the game comes back in the reply, before "</think>".
      const end = content.lastIndexOf("</think>");
      if (end >= 0) {
        reasoning ||= content.slice(0, end).replace(/^\s*<think>\s*/, "").trim();
        content = content.slice(end + "</think>".length).trim();
      }
      try {
        content = JSON.stringify(JSON.parse(content), null, 2);
      } catch {}
    } catch {}
    if (who === "_founders" && lastWho !== "_founders") clearLogs();
    const parts = [`\n===== #${id} ${started.toISOString()} ${kind} (${ms} ms, HTTP ${out.status}) =====\n`];
    for (const m of messages) parts.push(`--- ${m.role.toUpperCase()} ---\n${messageText(who, m.content)}\n`);
    if (reasoning) parts.push(`--- REASONING ---\n${reasoning}\n`);
    parts.push(`--- REPLY ---\n${content}\n`);
    lastWho = who;
    log(who, parts.join(""));
  })
  .listen(port, "127.0.0.1", () => console.log(`Logging prompts to ${dir}/<villager>.log: game URL http://127.0.0.1:${port} -> ${target}`));
