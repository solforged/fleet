// A stand-in for the Anthropic API: asks the agent to run one shell command, then finishes.
// Lets a real agent run end to end without an account.
import { createServer } from "node:http";

export async function fakeModel({ command, address = "127.0.0.1" }) {
  const seen = { tokens: new Set(), result: undefined, history: "" };
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const token = request.headers.authorization ?? request.headers["x-api-key"];
      if (token) seen.tokens.add(token);
      if (!/^\/v1\/messages(\?|$)/.test(request.url)) {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ input_tokens: 1 }));
      }
      reply(response, JSON.parse(body), command, seen);
    });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, address, resolve));
  return { seen, url: `http://${address}:${server.address().port}`, close: () => server.close() };
}

function reply(response, message, command, seen) {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const result = message.messages
    .flatMap(({ content }) => (Array.isArray(content) ? content : []))
    .find(({ type }) => type === "tool_result");
  if (message.stream) seen.history = JSON.stringify(message.messages);
  if (result) seen.result = typeof result.content === "string" ? result.content : JSON.stringify(result.content);
  const base = { id: "msg_fake", type: "message", role: "assistant", model: message.model };
  if (!message.stream) {
    response.setHeader("content-type", "application/json");
    const content = [{ type: "text", text: "ok" }];
    return response.end(JSON.stringify({ ...base, content, stop_reason: "end_turn", usage }));
  }
  const callTool = !result && message.tools?.some(({ name }) => name === "Bash");
  const block = callTool
    ? { type: "tool_use", id: "toolu_fake", name: "Bash", input: {} }
    : { type: "text", text: "" };
  const delta = callTool
    ? { type: "input_json_delta", partial_json: JSON.stringify({ command, description: "Trial command" }) }
    : { type: "text_delta", text: "finished" };
  const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  response.setHeader("content-type", "text/event-stream");
  send("message_start", { message: { ...base, content: [], stop_reason: null, usage } });
  send("content_block_start", { index: 0, content_block: block });
  send("content_block_delta", { index: 0, delta });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: callTool ? "tool_use" : "end_turn" }, usage: { output_tokens: 1 } });
  send("message_stop", {});
  response.end();
}
