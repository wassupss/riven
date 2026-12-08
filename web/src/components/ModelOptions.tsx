import { useT } from '../i18n'
import { codexModelLabel, isPinnedClaude, modelLabel, modelsFor, pinnedModels, type Cli } from '../lib/models'
import { useClaudeCatalog } from '../state/modelCatalog'
import { Select, type SelectEntry, type SelectProps } from './ui/select'

// The model picker of every model field in the app: the chat chip, the agent
// group forms, the schedule form and the settings default. There were five
// hand-written copies; the settings one had even lost fable.
//
// Aliases first, labelled with the version they run today ("Opus 5.5"), then the
// versions that can be pinned on purpose. Without the CLI's list (offline, or
// the CLI missing) it degrades to the bare aliases, exactly as before.
export function ModelSelect({
  cli,
  configDir,
  current,
  ...rest
}: Omit<SelectProps, 'options' | 'children'> & {
  cli: Cli | string | null | undefined
  configDir?: string
  /** The selected value, so a pinned version still shows before the list loads. */
  current?: string
}): JSX.Element {
  const t = useT()
  const catalog = useClaudeCatalog(cli === 'codex' ? undefined : configDir)
  const options: SelectEntry[] = []
  if (cli === 'codex') {
    for (const m of modelsFor('codex')) options.push({ value: m, label: codexModelLabel(m) })
  } else {
    const pinned = pinnedModels(catalog)
    const orphan = current && isPinnedClaude(current) && !pinned.some((p) => p.value === current)
    for (const m of modelsFor('claude')) options.push({ value: m, label: modelLabel(m, catalog) })
    if (pinned.length > 0 || orphan) {
      options.push({
        label: t('model.pinned'),
        options: [
          ...pinned.map((p) => ({ value: p.value, label: p.displayName })),
          ...(orphan && current ? [{ value: current, label: modelLabel(current, catalog) }] : [])
        ]
      })
    }
  }
  return <Select {...rest} options={options} />
}
