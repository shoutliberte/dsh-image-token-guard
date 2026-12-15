# dsh-image-token-guard

A small DeepSeek Harness (DSH) Host plugin that keeps conversations working on
routes whose server rejects the literal DeepSeek V4.1 image placeholder token,
currently Qwen Cloud's `deepseek-v4.1-flash-1214`.

## The problem

DeepSeek V4.1's reference encoder and chat template reject **any message text**
that contains the reserved image placeholder, even when the request carries no
image at all:

```json
{
  "error": {
    "code": "invalid_parameter_error",
    "param": null,
    "message": "Message text contains image placeholder '<｜deepseek_image｜>'. Use an image content block.",
    "type": "invalid_request_error"
  },
  "id": "chatcmpl-xxxxxxxxxxxxxxx-xxxxxxxxxxxxxx"
}
```

The token (`<`, U+FF5C, `deepseek_image`, U+FF5C, `>`) appears naturally in
text: a pasted error message, a fetched `chat_template.jinja`, a source file, or
a log. Because clients replay conversation history, a single occurrence wedges
the session on that route: every later request is rejected. The same text is
accepted by `deepseek-v4.1-flash-1017`, so the behavior depends on the serving
stack, not on the client.

Open-source serving stacks treat this as a bug and escape the literal spelling
to plain text instead of rejecting it (see
[vLLM PR #68468](https://github.com/vllm-project/vllm/pull/68468),
[vLLM issue #67017](https://github.com/vllm-project/vllm/issues/67017),
[SGLang issue #39274](https://github.com/sgl-project/sglang/issues/39274), and
DeepSeek's [`encoding.py`](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/encoding/encoding.py)).
This plugin applies the same escape on the client side until the route's
serving stack is updated.

## What it does

For the configured routes it replaces `<｜deepseek_image｜>` with
`<|deepseek_image|>` **before the text is committed to the session log**:

- **User messages and steering** — the `agent/pre-step` listener rewrites the
  final step decision, so the accepted messages are stored escaped.
- **Tool results** — the `tools/post-execute` listener rewrites the
  model-facing result content after spill and truncation policies have shaped
  it.

Both listeners register with `prepend: true`, so they run outermost and see the
final decision from the rest of the chain. Session-reference copies are
included, `grep`/`glob` spill still works, and listeners that compare message
identity (`messages.includes`) still see the original objects.

The session log remains the source of truth: the escaped spelling is what gets
committed, so replay and fork reproduce exactly what the model saw. The plugin
never rewrites DSH's frozen model requests.

## Requirements

- DeepSeek Harness `^0.3.0-rc.2` (declared as `engines.dsh`; tested on
  `0.3.0-rc.2`).
- A model route whose server rejects the literal token. The default route is
  `qwen-token-plan-individual/deepseek-v4.1-flash-1214` on Qwen Cloud Token
  Plan (individual).

## Install

```sh
git clone https://github.com/shoutliberte/dsh-image-token-guard.git
```

In DSH, open **Plugins** and choose **Add plugin**, then select the cloned
directory. The Host plugin activates immediately; no restart is needed. DSH
agents can perform the same step with the `plugin_manager` tool and
`install_bundle` on that directory.

## Verify

On the rejecting route, a new session that contains the literal token should
now succeed, and the transcript should show `<|deepseek_image|>` instead. The
plugin is Host-only and adds no UI.

Tested on DSH `0.3.0-rc.2` with Qwen Cloud Token Plan (individual),
`deepseek-v4.1-flash-1214`: the prompt that returns the 400 above succeeds with
the plugin installed.

## Configuration

The default route needs no configuration. Add routes when another endpoint
starts rejecting the token (for example, to keep a session safe when switching
between models):

```yaml
- id: image-token-guard
  name: dsh-image-token-guard
  config:
    routes:
      - qwen-token-plan-individual/deepseek-v4.1-flash-1214
      - qwen-token-plan-individual/deepseek-v4.1-flash-1017
    replacement: '<|deepseek_image|>'
```

- `routes`: `provider/model` keys. Omitted keeps the default; an invalid entry
  is ignored, and if none remain the default applies.
- `replacement`: plain-text spelling used in place of the reserved token. It
  must be a non-empty string that does not itself contain the reserved token.
  Defaults to `<|deepseek_image|>`.

A configuration change needs a profile recomposition (for example, toggling the
plugin row in **Plugins**, which recomposes it).

## Limitations

- **Existing sessions are not repaired.** A session that already contains the
  literal token keeps failing on the rejecting route; switch it to a tolerant
  model such as `deepseek-v4.1-flash-1017`, or start a new session.
- Text produced by the model itself (assistant text, reasoning, tool-call
  arguments) is not rewritten, because the loop owns that commit. A model that
  writes or quotes the reserved token can still poison the route.
- Runtime context and the system prompt are not rewritten; the loop appends its
  own recomputed runtime context, so escaping a runtime-context message during
  `agent/pre-step` is discarded.
- Messages another plugin appends directly instead of through the model step,
  such as chat import or compaction output, are not covered.
- A `tools/post-execute` listener that replaces the result through the value
  form (no content blocks) keeps its own rendering; the guard skips those.
- A plugin installed later that registers another prepend `agent/pre-step`
  listener can append text after this guard has run.
- The escape applies at log intake; switching a session from a tolerant route
  to a rejecting route keeps any earlier literal occurrences.
- This is a client-side workaround, not a fix for the server. Remove the plugin
  once the route's serving stack escapes the literal spelling itself.

## License

MIT. See [LICENSE](LICENSE).

## 日本語

DeepSeek V4.1 の配信側は、本文に予約画像トークン `<｜deepseek_image｜>` が含まれる
だけで 400 を返します（画像を含まない text-only リクエストでも発生）。このプラグインは、
DSH のセッションログに記録される前に `<|deepseek_image|>` へエスケープし、Qwen Cloud の
`deepseek-v4.1-flash-1214` でも会話を継続できるようにします。既存の汚染セッションは
修復しません。対象外の経路と制限は上記 Limitations を参照してください。ライセンスは MIT です。
