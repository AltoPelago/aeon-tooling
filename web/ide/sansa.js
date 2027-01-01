import { insertBracket, insertCompletionText, pickedCompletion } from '@codemirror/autocomplete'

// Use the normal bracket handler for each layer, so the user can type past
// both the quote and the surrounding selector without duplicating either.
function selector(label, detail, boost) {
  return {
    label, detail, boost, type: 'snippet',
    apply(view) {
      const outer = insertBracket(view.state, label[0])
      if (!outer) return
      const inner = label.length === 4 && insertBracket(outer.state, '"')
      view.dispatch(inner ? [outer, inner] : [outer])
    }
  }
}

const selectors = [
  selector('<"">', 'local namespace', 8),
  selector('[""]', 'quoted member', 7),
  selector('("")', 'name pattern', 6),
  ...[['*', 'children'], ['**', 'descendants'], ['@', 'attributes'], ['^', 'parent']]
    .map(([label, detail]) => ({ label, detail, type: 'keyword' }))
]

export function sansaSuggestions(sites, position, after) {
  if (!sites) return
  // CodeMirror has already paired the brackets, so the lexer saw both.
  const paired = after.startsWith(']') && sites.get(position + 1)
  if (paired?.index && paired.count) {
    const options = []
    for (let i = 0; i < Math.min(paired.count, 50); i++) {
      options.push({
        label: String(i), detail: 'index', type: 'constant', boost: 50 - i,
        apply(view, option, from, to) {
          view.dispatch({
            ...insertCompletionText(view.state, option.label + ']', from, to + 1),
            annotations: pickedCompletion.of(option)
          })
        }
      })
    }
    return { prefix: '', options }
  }
  const site = sites.get(position)
  if (!site || site.index) return
  const { root, prefix = '', members, count, object } = site
  const options = []
  if (count !== undefined) options.push(selector('[]', count + ' items', 40))
  if (object || root) options.push({ label: '.', type: 'keyword', detail: 'member', continueCompletion: true, boost: 15 })

  // On a complete container, append the next step rather than filtering
  // the selector menu against the member name that is already in the editor.
  const append = options.length > 0
  if (members) for (const member of members) {
    if (member.from === site.from) continue
    const label = root ? '.' + member.name : member.name
    if (append && (!label.startsWith(prefix) || label === prefix)) continue
    options.push({
      label, type: 'variable', detail: member.type, boost: 20,
      apply: append ? label.slice(prefix.length) : label,
      continueCompletion: member.container
    })
  }
  if (!append && site.prefix === '') options.push(...selectors)
  if (options.length) return { prefix: append ? '' : prefix, options }
}
