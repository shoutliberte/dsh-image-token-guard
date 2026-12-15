/**
 * Escape the reserved DeepSeek V4.1 image placeholder token before it enters
 * the session log, for routes whose serving stack rejects the literal spelling
 * (Qwen Cloud deepseek-v4.1-flash-1214 does). The log stays the source of
 * truth: the escaped spelling is what gets committed, so replay and fork
 * reproduce exactly what the model saw.
 */
import {
  DEFAULT_REPLACEMENT, RESERVED_IMAGE_TOKEN, escapeBlocks, escapeMessages, routeKey,
} from './escape.js'

/** Routes that reject the literal placeholder by default. */
const DEFAULT_ROUTES = ['qwen-token-plan-individual/deepseek-v4.1-flash-1214']

/**
 * Read the configured route set.
 * @param config - loader row config.
 * @returns accepted `provider/model` keys.
 */
function configuredRoutes(config) {
  const candidates = Array.isArray(config?.routes) ? config.routes : DEFAULT_ROUTES
  const routes = candidates.filter(route => typeof route === 'string' && route.includes('/'))
  return new Set(routes.length > 0 ? routes : DEFAULT_ROUTES)
}

/**
 * Read the configured plain-text spelling.
 * @param config - loader row config.
 * @returns a replacement that cannot itself contain the reserved token.
 */
function configuredReplacement(config) {
  const value = config?.replacement
  return typeof value === 'string' && value.length > 0 && !value.includes(RESERVED_IMAGE_TOKEN)
    ? value
    : DEFAULT_REPLACEMENT
}

/**
 * Resolve the route one agent will use for its next request.
 * @param agent - executing agent, when the call has one.
 * @returns current or last-requested provider/model selection.
 */
function selectionOf(agent) {
  try {
    const current = agent?.model?.current?.()
    if (current !== undefined && current !== null) return current
    return agent?.session?.requestHeader?.()?.config
  } catch {
    return undefined
  }
}

/**
 * Register the log-intake escape.
 * @param ctx - plugin context.
 * @param config - `{ routes?: string[], replacement?: string }`.
 */
export function apply(ctx, config) {
  const routes = configuredRoutes(config)
  const replacement = configuredReplacement(config)
  const targets = selection => routes.has(routeKey(selection))

  // User messages and steering enter the durable log here; escaping before
  // admission keeps the committed text and the model request identical.
  // prepend runs this listener outermost, so it rewrites the FINAL decision:
  // session-reference copies and other listeners' appended messages are
  // included, and downstream `messages.includes` identity checks still see
  // the original objects.
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || !targets(payload.modelSelection)) return decision
    const messages = escapeMessages(decision.messages, replacement)
    return messages === decision.messages ? decision : { ...decision, messages }
  }, { prepend: true })

  // Tool results are model-visible text too; fetched pages and command output
  // are the common way the reserved token enters a conversation. prepend runs
  // this listener outermost so spill/truncation policies see the original
  // result and shape it first; only their final content is escaped.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    if (!targets(selectionOf(exec.agent))) return decision
    if (decision.kind === 'block') {
      const feedback = escapeBlocks(decision.feedback, replacement)
      return feedback === decision.feedback ? decision : { ...decision, feedback }
    }
    if (decision.kind !== 'accept') return decision
    // A listener that accepted a replacement value keeps its own projection.
    if (decision.content === undefined && decision.value !== undefined) return decision
    const source = decision.content ?? result.content
    const content = escapeBlocks(source, replacement)
    const additionalContexts = decision.additionalContexts === undefined
      ? undefined
      : escapeMessages(decision.additionalContexts, replacement)
    const contentChanged = content !== source
    const contextsChanged = additionalContexts !== decision.additionalContexts
    if (!contentChanged && !contextsChanged) return decision
    return {
      ...decision,
      ...contentChanged ? { content } : {},
      ...contextsChanged ? { additionalContexts } : {},
    }
  }, { prepend: true })
}
