import { useEffect, useState } from 'react'
import { useAuth } from '../state/auth'
import { addTerminal } from '../dock/registry'
import { useUI } from '../state/ui'
import { useSettings } from '../state/settings'
import { useUsage } from '../state/usage'
import { promptInput } from './promptInput'
import { Button } from './ui/Controls'
import { useT } from '../i18n'
import { SettingsNote, SettingsRow } from './ui/settings-row'

interface AiAccount {
  id: 'claude' | 'codex'
  name: string
  loggedIn: boolean | null
  plan?: string
  email?: string
  org?: string
  mode?: 'subscription' | 'apikey'
  configDir?: string
}

// Sign in. Claude Code documents its browser login as INTERACTIVE (it can ask you
// to press `c` to copy the URL, or to paste a code back at its prompt), so it has
// to run in a real terminal — `claude setup-token` is the documented path for
// non-interactive environments, and it is not what we want here.
//
// What riven owes the user is the result: the settings window stays open and this
// polls `auth status` until the login lands, so the row reports the account itself
// instead of leaving you to guess whether the redirect worked.
// This lives OUTSIDE the component on purpose: the settings window closes so the
// login terminal is reachable, which unmounts the panel, and the watch has to
// outlive it to be able to bring the result back.
async function signInClaude(configDir?: string | null): Promise<void> {
  const dir = configDir ?? undefined
  const before = (await window.api.chat.accounts(dir)).find((a) => a.id === 'claude')
  // The terminal needs to be usable (it may ask for a pasted code), so get the
  // settings window out of the way rather than covering it.
  addTerminal(
    configDir ? `CLAUDE_CONFIG_DIR=${JSON.stringify(configDir)} claude auth login` : 'claude auth login'
  )
  useUI.getState().setSettingsOpen(false)
  // ~3 minutes, a slow but realistic browser flow. Each check is one short
  // `claude auth status` (~180ms) and the loop stops the moment the login lands.
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 2000))
    const now = (await window.api.chat.accounts(dir)).find((a) => a.id === 'claude')
    if (now?.loggedIn && (!before?.loggedIn || now.email !== before.email)) {
      // Plan usage is read with the account's own token, so it belongs to the new
      // account: refresh now instead of leaving the widget blank until the next
      // poll comes round.
      useUsage.getState().refresh()
      // Signed in: show it, rather than leaving the user to guess whether the
      // redirect worked. The panel re-queries on mount, so it reports the account.
      useUI.getState().openSettings('account')
      return
    }
  }
}

// Claude account profiles. riven stores only the CLAUDE_CONFIG_DIR of each; WHO
// each one is logged in as is asked of the CLI every time (`claude auth status`,
// ~180ms), so nothing here can go stale or disagree with the terminal.
function ClaudeProfiles(): JSX.Element | null {
  const t = useT()
  const profiles = useSettings((s) => s.settings.claudeProfiles)
  const activeId = useSettings((s) => s.settings.claudeProfileId)
  const set = useSettings((s) => s.set)
  const [who, setWho] = useState<Record<string, AiAccount | null>>({})

  // One query per profile, in parallel, only while this panel is open.
  useEffect(() => {
    let dead = false
    void Promise.all(
      profiles.map(async (p) => {
        const list = await window.api.chat.accounts(p.dir ?? undefined)
        return [p.id, list.find((a) => a.id === 'claude') ?? null] as const
      })
    ).then((pairs) => {
      if (!dead) setWho(Object.fromEntries(pairs))
    })
    return () => {
      dead = true
    }
  }, [profiles])

  const addProfile = async (): Promise<void> => {
    const label = await promptInput({
      title: t('settings.account.profileNamePrompt'),
      initial: t('settings.account.profileDefaultName')
    })
    if (!label?.trim()) return
    const id = Math.random().toString(36).slice(2, 10)
    const dir = await window.api.chat.profileDir(id)
    // The FIRST time, adopt the existing login as a `dir: null` profile: nothing
    // is moved and the user is never asked to sign in again for it.
    const base = profiles.length
      ? profiles
      : [{ id: 'default', label: t('settings.account.defaultProfile'), dir: null }]
    set({
      claudeProfiles: [...base, { id, label: label.trim(), dir }],
      claudeProfileId: activeId ?? base[0].id
    })
    // Sign the new profile in. The settings window reopens on the account tab
    // once the login lands, so the list shows who it is.
    void signInClaude(dir)
  }

  const removeProfile = (id: string): void => {
    const left = profiles.filter((p) => p.id !== id)
    set({
      // Dropping back to one profile removes the concept again: with a single
      // `dir: null` entry riven injects nothing, exactly like a fresh install.
      claudeProfiles: left.length === 1 && left[0].dir === null ? [] : left,
      claudeProfileId: activeId === id ? (left[0]?.id ?? null) : activeId
    })
  }

  // With no profiles yet the single stored login is all there is, and logging out
  // and back in REPLACES it — which is the trap: someone signing into a team seat
  // loses their personal login without being told. So say what the button is for
  // right where that decision gets made.
  if (!profiles.length)
    return (
      <>
        <SettingsRow>
          <Button onClick={() => void addProfile()}>{t('settings.account.addProfile')}</Button>
        </SettingsRow>
        <SettingsNote>{t('settings.account.addProfileHint')}</SettingsNote>
      </>
    )

  return (
    <>
      <div className="section-label">{t('settings.account.profilesTitle')}</div>
      {profiles.map((p) => {
        const a = who[p.id]
        const detail = !a
          ? t('settings.account.aiChecking')
          : a.loggedIn
            ? [a.email, a.org, a.plan].filter(Boolean).join(' · ')
            : t('settings.account.aiSignedOut')
        return (
          <div className="ai-account-row" key={p.id}>
            <input
              type="radio"
              name="claude-profile"
              checked={activeId === p.id}
              onChange={() => set({ claudeProfileId: p.id })}
            />
            <div className="ai-account-meta">
              <span className="ai-account-name">{p.label}</span>
              <span className="ai-account-status">{detail}</span>
            </div>
            {a &&
              (a.loggedIn ? (
                <Button
                  onClick={() => {
                    setWho((w) => ({ ...w, [p.id]: null }))
                    void window.api.chat
                      .logout(p.dir ?? undefined)
                      .then(() => window.api.chat.accounts(p.dir ?? undefined))
                      .then((list) =>
                        setWho((w) => ({ ...w, [p.id]: list.find((x) => x.id === 'claude') ?? null }))
                      )
                  }}
                >
                  {t('settings.account.aiLogout')}
                </Button>
              ) : (
                <Button onClick={() => void signInClaude(p.dir)}>
                  {t('settings.account.aiLogin')}
                </Button>
              ))}
            <Button onClick={() => removeProfile(p.id)}>{t('settings.account.removeProfile')}</Button>
          </div>
        )
      })}
      <SettingsRow>
        <Button onClick={() => void addProfile()}>{t('settings.account.addProfile')}</Button>
      </SettingsRow>
      <SettingsNote>{t('settings.account.profilesNote')}</SettingsNote>
    </>
  )
}

// The AI CLI accounts (Claude Code, Codex) connected via their own `/login`. Read
// locally from each CLI's credential store; login/logout run in a terminal.
function AiAccounts(): JSX.Element {
  const t = useT()
  const [all, setAll] = useState<AiAccount[] | null>(null)
  const hasProfiles = useSettings((s) => s.settings.claudeProfiles.length > 0)
  const load = (): void => {
    window.api.chat.accounts().then(setAll)
  }
  useEffect(load, [])
  // Once profiles exist, the profile list below owns the Claude account (and shows
  // it per profile), so keeping this row too would show the same login twice.
  const accounts = hasProfiles ? (all ?? []).filter((a) => a.id !== 'claude') : all
  const setAccounts = setAll

  const cap = (s?: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '')
  const manage = async (a: AiAccount, action: 'login' | 'logout'): Promise<void> => {
    // Logging out asks the user nothing, so it runs in the background and the row
    // refreshes in place. Only login needs a terminal: that one runs a browser
    // OAuth flow and may ask for a code to be pasted back.
    if (a.id === 'claude') {
      if (action === 'logout') {
        setAccounts(null) // shows the "checking" line while it runs
        await window.api.chat.logout()
        load()
        useUsage.getState().refresh() // the old account's usage no longer applies
      } else void signInClaude() // closes settings, reopens it when signed in
      return
    }
    addTerminal(`codex ${action}`)
    useUI.getState().setSettingsOpen(false)
  }

  return (
    <>
      <div className="section-label">{t('settings.account.aiTitle')}</div>
      {accounts === null ? (
        <SettingsNote>{t('settings.account.aiChecking')}</SettingsNote>
      ) : accounts.length === 0 ? (
        <SettingsNote>{t('settings.account.aiNone')}</SettingsNote>
      ) : (
        accounts.map((a) => {
          const status =
            a.loggedIn === null
              ? t('settings.account.aiUnknown')
              : a.loggedIn
                ? a.mode === 'apikey'
                  ? t('settings.account.aiApiKey')
                  : [a.email, a.org, a.plan && `${cap(a.plan)} ${t('settings.account.aiPlan')}`]
                      .filter(Boolean)
                      .join(' · ') || t('settings.account.aiSignedIn')
                : t('settings.account.aiSignedOut')
          return (
            <div className="ai-account-row" key={a.id}>
              <span className={`ai-account-dot${a.loggedIn ? ' on' : a.loggedIn === false ? ' off' : ''}`} />
              <div className="ai-account-meta">
                <span className="ai-account-name">{a.name}</span>
                <span className="ai-account-status">{status}</span>
              </div>
              <Button onClick={() => void manage(a, a.loggedIn ? 'logout' : 'login')}>
                {a.loggedIn ? t('settings.account.aiLogout') : t('settings.account.aiLogin')}
              </Button>
            </div>
          )
        })
      )}
      <SettingsNote>{t('settings.account.aiNote')}</SettingsNote>
      <ClaudeProfiles />
    </>
  )
}

function ProviderIcon({ provider }: { provider: 'google' | 'github' }): JSX.Element {
  if (provider === 'github') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 .5C5.73.5.5 5.73.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.34-1.3-1.7-1.3-1.7-1.06-.72.08-.71.08-.71 1.17.08 1.79 1.2 1.79 1.2 1.04 1.79 2.73 1.27 3.4.97.1-.75.4-1.27.73-1.56-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.2-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z" />
      </svg>
    )
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.52 12.27c0-.82-.07-1.6-.2-2.36H12v4.47h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.57-5.17 3.57-8.74Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.29a12 12 0 0 0 0 10.78l3.98-3.1Z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.29 6.61l3.98 3.1C6.22 6.86 8.87 4.75 12 4.75Z" />
    </svg>
  )
}

export default function AccountSettings(): JSX.Element {
  const t = useT()
  const configured = useAuth((s) => s.configured)
  const status = useAuth((s) => s.status)
  const user = useAuth((s) => s.user)
  const syncStatus = useAuth((s) => s.syncStatus)
  const error = useAuth((s) => s.error)
  const signIn = useAuth((s) => s.signIn)
  const signOut = useAuth((s) => s.signOut)
  const syncNow = useAuth((s) => s.syncNow)

  if (!configured) {
    return (
      <>
        <div className="section-label">{t('settings.account.title')}</div>
        <SettingsNote>{t('settings.account.notConfigured')}</SettingsNote>
        <SettingsNote className="account-code">
          VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
        </SettingsNote>
        <AiAccounts />
      </>
    )
  }

  if (user) {
    const name = (user.user_metadata?.name as string) || (user.user_metadata?.full_name as string) || user.email || 'user'
    const avatar = user.user_metadata?.avatar_url as string | undefined
    const syncLabel =
      syncStatus === 'syncing'
        ? t('settings.account.syncing')
        : syncStatus === 'synced'
          ? t('settings.account.synced')
          : syncStatus === 'error'
            ? t('settings.account.syncError')
            : ''
    return (
      <>
        <div className="section-label">{t('settings.account.title')}</div>
        <div className="account-card">
          {avatar ? (
            <img className="account-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
          ) : (
            <div className="account-avatar account-avatar-fallback">{name.slice(0, 1).toUpperCase()}</div>
          )}
          <div className="account-meta">
            <div className="account-name">{name}</div>
            {user.email && <div className="account-email">{user.email}</div>}
          </div>
          <Button size="sm" onClick={() => void signOut()}>
            {t('settings.account.signOut')}
          </Button>
        </div>

        <SettingsRow className="account-sync-row">
          <span className={`account-sync-status account-sync-${syncStatus}`}>{syncLabel}</span>
          <Button size="sm" onClick={() => void syncNow()} disabled={syncStatus === 'syncing'}>
            {t('settings.account.syncNow')}
          </Button>
        </SettingsRow>
        <SettingsNote>{t('settings.account.syncNote')}</SettingsNote>
        {error && <SettingsNote className="account-error">{error}</SettingsNote>}
        <AiAccounts />
      </>
    )
  }

  const busy = status === 'loading'
  return (
    <>
      <div className="section-label">{t('settings.account.title')}</div>
      <SettingsNote>{t('settings.account.signInIntro')}</SettingsNote>
      <div className="account-providers">
        <button className="account-provider-btn" disabled={busy} onClick={() => void signIn('github')}>
          <ProviderIcon provider="github" />
          <span>{t('settings.account.continueGithub')}</span>
        </button>
      </div>
      {busy && <SettingsNote>{t('settings.account.waiting')}</SettingsNote>}
      <SettingsNote>{t('settings.account.syncNote')}</SettingsNote>
      {error && <SettingsNote className="account-error">{error}</SettingsNote>}
      <AiAccounts />
    </>
  )
}
