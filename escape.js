/** Reserved DeepSeek V4.1 image placeholder: fullwidth U+FF5C bars around the name. */
export const RESERVED_IMAGE_TOKEN = '<｜deepseek_image｜>'

/** Plain-text spelling that no serving stack treats as the reserved control token. */
export const DEFAULT_REPLACEMENT = '<|deepseek_image|>'

/**
 * Replace every literal reserved token in one string.
 * @param text - source text.
 * @param replacement - plain-text spelling to substitute.
 * @returns the original string when it contains no reserved token.
 */
export function escapeText(text, replacement = DEFAULT_REPLACEMENT) {
  return text.includes(RESERVED_IMAGE_TOKEN) ? text.split(RESERVED_IMAGE_TOKEN).join(replacement) : text
}

/**
 * Replace the reserved token in model-visible text and reasoning blocks.
 * @param content - content block list.
 * @param replacement - plain-text spelling to substitute.
 * @returns the same array when nothing changed.
 */
export function escapeBlocks(content, replacement = DEFAULT_REPLACEMENT) {
  if (!Array.isArray(content)) return content
  let changed = false
  const blocks = content.map((block) => {
    if (block === null || typeof block !== 'object') return block
    if ((block.type === 'text' || block.type === 'reasoning')
      && typeof block.text === 'string' && block.text.includes(RESERVED_IMAGE_TOKEN)) {
      changed = true
      return { ...block, text: escapeText(block.text, replacement) }
    }
    return block
  })
  return changed ? blocks : content
}

/**
 * Replace the reserved token in every message's content blocks.
 * @param messages - message list.
 * @param replacement - plain-text spelling to substitute.
 * @returns the same array when nothing changed.
 */
export function escapeMessages(messages, replacement = DEFAULT_REPLACEMENT) {
  if (!Array.isArray(messages)) return messages
  let changed = false
  const next = messages.map((message) => {
    if (message === null || typeof message !== 'object') return message
    const content = escapeBlocks(message.content, replacement)
    if (content === message.content) return message
    changed = true
    return { ...message, content }
  })
  return changed ? next : messages
}

/**
 * Route key for one model selection.
 * @param selection - provider and model pair.
 * @returns `provider/model`, or undefined without a selection.
 */
export function routeKey(selection) {
  return selection === null || selection === undefined ? undefined : `${selection.provider}/${selection.model}`
}
