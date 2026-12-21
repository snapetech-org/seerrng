import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, assertLumenMutationAllowed, csrfHeaders } from '../api';
import { isAdministrator, useAuth } from '../auth';
import { BrandMark } from '../components/brand';
import { FoldSections, Section } from '../components/cards';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { ExperienceEditor } from '../components/ExperienceEditor';
import { playerName } from '../components/MusicPlayback';
import {
  HelpTip,
  RelatedSettingFooter,
  SettingRow,
} from '../components/SettingRow';
import { useToast } from '../components/toast';
import { isCompanionBrandingPath, parseCompanionConfig } from '../configImport';
import { embedded, lumenAdminUrl } from '../deployment';
import { friendlyError } from '../errors';
import {
  cloneTemplateToProfile,
  countUsersPerProfile,
  duplicateExperienceProfile,
  EXPERIENCE_LIMITS,
  EXPERIENCE_TEMPLATES,
  migrateLegacyConfig,
  normalizeExperienceConfig,
  TEMPLATE_ORDER,
  type ExperienceConfig,
  type ExperienceProfile,
  type ExperienceTemplateId,
} from '../experience';
import { usePublicSettings } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  logoShapeOf,
  mediaServer,
  resolveBrandNameStyle,
  resolveSite,
  type BrandNameStyle,
  type LogoShape,
} from '../mediaServer';
import {
  allowedMusicPlayers,
  asMusicPlayer,
  MUSIC_PLAYERS,
  type MusicPlayer,
} from '../musicPlayback';
import {
  saveExperienceConfig,
  useExperience,
  usePrefs,
  type AdminConfig,
} from '../settings';

// Admins configure member experience profiles and Lumen settings, saved as lumen-config.json;
// every browser reads it on its next load.
type Edit = (c: AdminConfig) => AdminConfig;

function Upload({
  kind,
  native = false,
  ready,
  uploading,
  onFile,
}: {
  kind: 'logo' | 'icon';
  native?: boolean;
  ready: boolean; // writable storage and the current settings loaded
  uploading: 'logo' | 'icon' | null;
  onFile: (kind: 'logo' | 'icon', file: File) => void;
}) {
  const { t } = useLumenLocale();
  const admin = (key: string, fallback: string) =>
    t(`lumen.adminSettings.${key}`, fallback);
  const label =
    kind === 'logo' ? admin('logo', 'Logo') : admin('tabIcon', 'Tab icon');
  return ready ? (
    <label className="btn btn-tonal btn-sm cfg-upload">
      {uploading === kind
        ? admin('uploading', 'Uploading…')
        : admin('upload', 'Upload')}
      <input
        type="file"
        className="sr"
        accept={
          embedded
            ? 'image/png,image/jpeg,image/webp'
            : 'image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon'
        }
        aria-label={
          native
            ? kind === 'logo'
              ? admin('uploadNativeLogo', 'Upload Native Logo')
              : admin('uploadNativeIcon', 'Upload Native Icon')
            : admin(
                kind === 'logo' ? 'uploadLogo' : 'uploadTabIcon',
                `Upload ${label.toLowerCase()}`
              )
        }
        disabled={!!uploading}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onFile(kind, f);
        }}
      />
    </label>
  ) : (
    <button
      className="btn btn-tonal btn-sm"
      disabled
      title={admin(
        'uploadUnavailable',
        'Upload needs writable storage and the current settings. See the message above.'
      )}
    >
      {admin('upload', 'Upload')}
    </button>
  );
}

const clone = (c: AdminConfig): AdminConfig =>
  JSON.parse(JSON.stringify(c || {}));

export default function LumenSettings() {
  const { user } = useAuth();
  const pub = usePublicSettings();
  const { t } = useLumenLocale();
  // Profiles are presentation, never permission: the server enforces access control.
  const experienceHook = useExperience();
  const admin = (
    key: string,
    fallback: string,
    values?: Record<string, string | number>
  ) => t(`lumen.adminSettings.${key}`, fallback, values);
  const {
    adminConfig,
    adminConfigState,
    retryAdminConfig,
    adminSaved,
    experienceConfig,
    experienceRevision,
    experienceState,
    retryExperienceConfig,
    experienceSaved,
  } = usePrefs();
  const toast = useToast();
  const loaded = adminConfigState === 'ready';
  const [experienceDraft, setExperienceDraft] =
    useState<ExperienceConfig | null>(null);
  const experienceDraftRef = useRef<ExperienceConfig | null>(null);
  experienceDraftRef.current = experienceDraft;
  const experienceDraftRevision = useRef(experienceRevision);
  const edits = useRef<Edit[]>([]);
  const replay = (base: AdminConfig) =>
    edits.current.reduce((c, edit) => edit(c), clone(base));
  const [cfg, setCfgState] = useState<AdminConfig>(() => replay(adminConfig));
  useEffect(() => {
    setCfgState(replay(adminConfig));
  }, [adminConfig]);
  const setCfg = (edit: Edit) => {
    edits.current.push(edit);
    setCfgState(edit);
  };
  const isAdmin = isAdministrator(user?.permissions);
  const [directoryUsers, setDirectoryUsers] = useState<
    { id: number; permissions: number }[]
  >([]);
  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    api<{ results?: { id: number; permissions: number }[] }>(
      '/user?take=500&skip=0'
    )
      .then((res) => {
        if (live && Array.isArray(res?.results)) setDirectoryUsers(res.results);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [isAdmin]);
  type ProfilePrompt =
    | { kind: 'fromTemplate'; templateId: ExperienceTemplateId }
    | { kind: 'rename'; profileId: string }
    | { kind: 'duplicate'; profileId: string };
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profilePrompt, setProfilePrompt] = useState<ProfilePrompt | null>(
    null
  );
  const [profileNameInput, setProfileNameInput] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ExperienceProfile | null>(
    null
  );
  const [deleteMoveTargetId, setDeleteMoveTargetId] = useState('');
  // can this server save the file itself? null while asking
  const [saveState, setSaveState] = useState<{
    canSave: boolean;
    folder?: string;
    uid?: number;
    gid?: number;
    message?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importDraft, setImportDraft] = useState(false);
  const [missingBranding, setMissingBranding] = useState<('logo' | 'icon')[]>(
    []
  );
  const [storageCheck, setStorageCheck] = useState(0);
  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    fetch(`${lumenAdminUrl}/config`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (d) =>
          live &&
          setSaveState(
            d && typeof d.canSave === 'boolean' ? d : { canSave: false }
          )
      )
      .catch(() => live && setSaveState({ canSave: false }));
    return () => {
      live = false;
    };
  }, [isAdmin, storageCheck]);

  const effectiveExperience = useMemo(() => {
    if (experienceDraft) return experienceDraft;
    if (experienceConfig && experienceConfig.profiles.length > 0) {
      return experienceConfig;
    }
    return migrateLegacyConfig(
      {
        defaults: cfg.defaults,
        locked: cfg.locked,
        youPage: cfg.youPage,
      },
      t('lumen.experience.template.standard.name', 'Standard')
    );
  }, [
    experienceDraft,
    experienceConfig,
    cfg.defaults,
    cfg.locked,
    cfg.youPage,
    t,
  ]);
  const setExperience = (
    updater: (current: ExperienceConfig) => ExperienceConfig
  ) => {
    const nextExp = updater(effectiveExperience);
    if (!experienceDraft) experienceDraftRevision.current = experienceRevision;
    setExperienceDraft(nextExp);
    setCfg((c) => {
      if (
        c.experience === undefined &&
        c.youPage === undefined &&
        c.locked === undefined &&
        c.defaults === undefined
      ) {
        return c;
      }
      const nextConfig: AdminConfig = { ...c };
      // Legacy keys migrate out of lumen-config.json into server experience storage.
      delete nextConfig.experience;
      delete nextConfig.youPage;
      delete nextConfig.locked;
      delete nextConfig.defaults;
      return nextConfig;
    });
  };
  const profileUserCounts = useMemo(
    () => countUsersPerProfile(directoryUsers, effectiveExperience),
    [directoryUsers, effectiveExperience]
  );
  const editingProfile =
    effectiveExperience.profiles.find((p) => p.id === editingProfileId) ?? null;

  const setBrand = (k: 'name' | 'logo' | 'icon' | 'logoShape', v: string) =>
    setCfg((c) => {
      const b = { ...c.branding };
      // "rounded" is the default, so it needn't be written down
      if ((v === '' && k !== 'name') || (k === 'logoShape' && v === 'rounded'))
        delete b[k];
      else if (k === 'logoShape') b.logoShape = logoShapeOf(v);
      else b[k] = v;
      return { ...c, branding: b };
    });
  const setNameStyle = (patch?: Partial<BrandNameStyle>) =>
    setCfg((c) => {
      const branding = { ...c.branding };
      if (patch) branding.nameStyle = { ...branding.nameStyle, ...patch };
      else delete branding.nameStyle;
      return { ...c, branding };
    });
  const shape = logoShapeOf(cfg.branding?.logoShape);
  const musicApps = allowedMusicPlayers(cfg.musicPlayers);
  const defaultProfile =
    effectiveExperience.profiles.find(
      (p) => p.id === effectiveExperience.defaultProfileId
    ) ?? effectiveExperience.profiles[0];
  const savedDefault =
    asMusicPlayer(
      defaultProfile?.settings.defaults.musicPlayer ?? cfg.defaults?.musicPlayer
    ) ?? 'aurral';
  const musicDefault = musicApps.includes(savedDefault)
    ? savedDefault
    : (musicApps[0] ?? savedDefault);
  const setMusicApps = (apps: MusicPlayer[]) =>
    setCfg((c) => ({
      ...c,
      musicPlayers: MUSIC_PLAYERS.filter((app) => apps.includes(app)),
    }));
  const setMusicDefaultApp = (value: string) =>
    setExperience((exp) => ({
      ...exp,
      profiles: exp.profiles.map((p) =>
        p.id === (exp.defaultProfileId || exp.profiles[0]?.id)
          ? {
              ...p,
              settings: {
                ...p.settings,
                defaults: { ...p.settings.defaults, musicPlayer: value },
              },
            }
          : p
      ),
    }));
  const setTop = (k: string, v: string | boolean | undefined) =>
    setCfg((c) => {
      const n = { ...c };
      if (v === undefined || v === '') delete n[k];
      else n[k] = v;
      return n;
    });

  // Experience profiles live on the server; never serialize `experience` into lumen-config.json.
  const savePayload = useMemo(() => {
    const next: AdminConfig = { ...cfg };
    delete next.experience;
    if (next.branding?.nameStyle) {
      next.branding = {
        ...next.branding,
        nameStyle: resolveBrandNameStyle(next.branding.nameStyle),
      };
    }
    return next;
  }, [cfg]);
  const json = useMemo(
    () => JSON.stringify(savePayload, null, 2) + '\n',
    [savePayload]
  );
  const importConfig = async (file: File) => {
    if (file.size > 64 * 1024) {
      toast(
        admin(
          'importTooLarge',
          'Choose a Lumen configuration file of up to 64 KiB.'
        )
      );
      return;
    }
    setImporting(true);
    try {
      const imported = parseCompanionConfig(await file.text());
      const missing = (['logo', 'icon'] as const).filter((kind) =>
        isCompanionBrandingPath(imported.branding?.[kind])
      );
      for (const kind of missing) delete imported.branding?.[kind];
      const importedExp = normalizeExperienceConfig(imported.experience);
      delete imported.experience;
      if (importedExp && importedExp.profiles.length > 0) {
        experienceDraftRevision.current = experienceRevision;
        setExperienceDraft(importedExp);
        delete imported.youPage;
        delete imported.locked;
        delete imported.defaults;
      }
      setCfg(() => imported);
      setMissingBranding(missing);
      setImportDraft(true);
      toast(
        admin(
          'importLoaded',
          'Configuration loaded into your draft. Review it before saving.'
        )
      );
    } catch (error) {
      toast(
        friendlyError(
          error,
          admin('fileReadFailed', 'Could not read the file.'),
          t
        )
      );
    } finally {
      setImporting(false);
    }
  };
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([json], { type: 'application/json' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lumen-config.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const putConfig = async (body: string) => {
    assertLumenMutationAllowed();
    const r = await fetch(`${lumenAdminUrl}/config`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
      body,
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.message || `Couldn’t save (${r.status})`);
  };
  const migrationAttempted = useRef(false);
  useEffect(() => {
    if (!isAdmin || migrationAttempted.current) return;
    if (
      adminConfigState !== 'ready' ||
      experienceState !== 'ready' ||
      saveState === null
    ) {
      return;
    }
    if (
      !Object.hasOwn(adminConfig, 'experience') ||
      adminConfig.experience == null
    ) {
      return;
    }
    migrationAttempted.current = true;
    const legacyExp = normalizeExperienceConfig(adminConfig.experience);
    const run = async () => {
      try {
        if (
          legacyExp &&
          legacyExp.profiles.length > 0 &&
          (!experienceConfig || experienceConfig.profiles.length === 0)
        ) {
          let payload = legacyExp;
          try {
            const { saved, revision } = await saveExperienceConfig(
              payload,
              experienceRevision
            );
            experienceSaved(saved, revision);
          } catch (firstErr) {
            if (Object.keys(payload.assignments).length > 0) {
              const res = await api<{ results?: { id: number }[] }>(
                '/user?take=500&skip=0'
              ).catch(() => null);
              if (res?.results) {
                const validIds = new Set(res.results.map((u) => String(u.id)));
                const filteredAssignments = Object.fromEntries(
                  Object.entries(payload.assignments).filter(([uid]) =>
                    validIds.has(uid)
                  )
                );
                payload = { ...payload, assignments: filteredAssignments };
                const { saved, revision } = await saveExperienceConfig(
                  payload,
                  experienceRevision
                );
                experienceSaved(saved, revision);
              } else {
                throw firstErr;
              }
            } else {
              throw firstErr;
            }
          }
        }
        if (saveState.canSave) {
          const cleaned: AdminConfig = { ...adminConfig };
          delete cleaned.experience;
          delete cleaned.youPage;
          delete cleaned.locked;
          delete cleaned.defaults;
          await putConfig(JSON.stringify(cleaned, null, 2) + '\n');
          adminSaved(cleaned);
        }
      } catch (err) {
        toast(
          friendlyError(
            err,
            t(
              'lumen.experience.migrationFailed',
              'Could not import experience profiles from lumen-config.json.'
            ),
            t
          )
        );
      }
    };
    void run();
  }, [
    isAdmin,
    adminConfigState,
    experienceState,
    saveState,
    adminConfig,
    experienceConfig,
    experienceRevision,
    experienceSaved,
    adminSaved,
    toast,
    t,
  ]);
  const save = async () => {
    if (!loaded) return;
    const colors = [
      cfg.branding?.nameStyle?.color,
      cfg.branding?.nameStyle?.accentColor,
    ];
    if (colors.some((color) => color && !/^#[0-9a-f]{6}$/i.test(color))) {
      toast(
        admin(
          'invalidNameColor',
          'Enter a six-digit hex color for each name color.'
        )
      );
      return;
    }
    setSaving(true);
    // changes made while this save is on its way stay in the draft
    const sent = edits.current.length;
    const draftExp = experienceDraftRef.current;
    try {
      if (draftExp) {
        const { saved, revision } = await saveExperienceConfig(
          draftExp,
          experienceDraftRevision.current
        );
        experienceSaved(saved, revision);
        setExperienceDraft(null);
      }
      await putConfig(json);
      setImportDraft(false);
      edits.current = edits.current.slice(sent);
      adminSaved(JSON.parse(json));
      toast(
        admin(
          'saveSuccess',
          'Saved. Everyone gets it the next time they open Lumen.'
        )
      );
    } catch (e) {
      toast(friendlyError(e, admin('saveFailed', 'Couldn’t save'), t));
    } finally {
      setSaving(false);
    }
  };
  // Logo and tab icon: the server keeps the image (a new file name each time, so no browser
  // shows an old copy) and its address goes straight into the saved settings. Other changes
  // on this page stay unsaved until Save.
  const [uploading, setUploading] = useState<'logo' | 'icon' | null>(null);
  const upload = async (kind: 'logo' | 'icon', file: File, native = false) => {
    if (!loaded) return;
    if (file.size > 2 * 1024 * 1024) {
      toast(admin('imageTooLarge', 'Choose an image of up to 2 MB.'));
      return;
    }
    setUploading(kind);
    try {
      assertLumenMutationAllowed();
      const r = await fetch(`${lumenAdminUrl}/branding/${kind}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          ...csrfHeaders(),
        },
        body: file,
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || typeof d?.url !== 'string')
        throw new Error(d?.message || `Couldn’t upload (${r.status})`);
      if (native) {
        setCfg((c) => ({
          ...c,
          nativeBranding: {
            ...c.nativeBranding,
            mode: 'custom',
            [kind]: d.url,
          },
        }));
        toast(admin('imageDraftAdded', 'Image added to your draft.'));
        return;
      }
      if (importDraft) {
        setBrand(kind, d.url);
        setMissingBranding((previous) =>
          previous.filter((item) => item !== kind)
        );
        toast(admin('imageDraftAdded', 'Image added to your draft.'));
        return;
      }
      const saved: AdminConfig = {
        ...adminConfig,
        branding: { ...(adminConfig?.branding || {}), [kind]: d.url },
      };
      delete saved.experience;
      await putConfig(JSON.stringify(saved, null, 2) + '\n');
      // the draft shows the new image too, over any address typed in before
      setBrand(kind, d.url);
      adminSaved(saved);
      toast(
        admin('imageSaveSuccess', '{asset} uploaded and saved for everyone.', {
          asset:
            kind === 'logo'
              ? admin('logo', 'Logo')
              : admin('tabIcon', 'Tab icon'),
        })
      );
    } catch (e) {
      toast(friendlyError(e, admin('uploadFailed', 'Couldn’t upload'), t));
    } finally {
      setUploading(null);
    }
  };
  const canWrite = !!saveState?.canSave && loaded;
  const onFile = (kind: 'logo' | 'icon', f: File) => void upload(kind, f);
  const copy = () =>
    navigator.clipboard
      ?.writeText(json)
      .then(() => toast(admin('copied', 'Copied lumen-config.json')))
      .catch(() =>
        toast(
          admin('copyFailed', 'Couldn’t copy. Select the text below instead.')
        )
      );

  if (!isAdmin)
    return (
      <div className="empty">
        <b>{admin('adminsOnly', 'Admins only')}</b>
        {admin('adminsOnlyHelp', 'These settings change Lumen for everyone.')}
      </div>
    );

  return (
    <>
      <header className="ph">
        <div className="ph-row">
          <div>
            <Link className="btn btn-quiet btn-sm" to="/admin">
              <Icon name="chevL" size="sm" />{' '}
              {t('lumen.admin.title', 'Administration')}
            </Link>
            <h1>{admin('title', 'Member experience')}</h1>
          </div>
        </div>
        <p className="sub">
          {saveState?.canSave ? (
            <>
              {admin('introReady', 'Pick what everyone gets, then select')}{' '}
              <b>{admin('saveForEveryone', 'Save for everyone')}</b>.
            </>
          ) : (
            <>
              {admin(
                'introReadOnly',
                'Save and Upload need writable storage. You can still download your settings.'
              )}
            </>
          )}{' '}
          {admin(
            'introApply',
            'People see the change the next time they open Lumen. “Always on” and “Always off” can’t be changed on anyone’s You page; the others are just where everyone starts.'
          )}
        </p>
      </header>
      <FoldSections>
        {saveState && !saveState.canSave && (
          <div className="note" role="status">
            <p>
              {embedded
                ? (saveState.message ??
                  admin(
                    'storageIncluded',
                    'Included Lumen cannot save its settings. Check that SeerrNG’s config volume is writable.'
                  ))
                : saveState.folder === 'readonly'
                  ? admin(
                      'storageReadOnly',
                      'Lumen cannot write to /lumen-data. Mount it read-write and give its host folder to UID:GID {uid}:{gid}.',
                      {
                        uid: saveState.uid ?? 'the container user',
                        gid: saveState.gid ?? 'the container group',
                      }
                    )
                  : saveState.folder === 'missing'
                    ? admin(
                        'storageMissing',
                        'Mount a writable host folder at /lumen-data to enable Save and Upload.'
                      )
                    : admin(
                        'storageUnknown',
                        'Could not check Lumen storage. Check the container logs, then try again.'
                      )}
            </p>
            {embedded && saveState.uid != null && saveState.gid != null && (
              <p>
                {admin(
                  'containerIdentity',
                  'SeerrNG runs as UID {uid} and GID {gid}.',
                  { uid: saveState.uid, gid: saveState.gid }
                )}
              </p>
            )}
            <button
              className="btn btn-tonal btn-sm"
              onClick={() => setStorageCheck((n) => n + 1)}
            >
              {admin('checkStorage', 'Check storage again')}
            </button>
            {!embedded && (
              <p>
                {admin('composePrefix', 'Compose: put')}{' '}
                <code>user: "1000:1000"</code>{' '}
                {admin('composeMiddle', 'beside')} <code>environment:</code>
                {admin(
                  'composeSuffix',
                  ', with the same indentation. It is not an environment variable.'
                )}
              </p>
            )}
            <p>
              {admin('draftRetained', 'Your draft stays here while you check.')}
            </p>
          </div>
        )}

        {adminConfigState === 'failed' ? (
          <div className="note" role="alert">
            <p>
              {admin(
                'loadFailed',
                'Couldn’t load the current settings, so Save and Upload are off: they would replace settings this page hasn’t seen.'
              )}
            </p>
            <button className="btn btn-tonal btn-sm" onClick={retryAdminConfig}>
              {admin('tryAgain', 'Try again')}
            </button>
          </div>
        ) : (
          adminConfigState === 'loading' && (
            <div className="note" role="status">
              <p>{admin('loading', 'Loading the current settings…')}</p>
            </div>
          )
        )}

        {experienceState === 'failed' && (
          <div className="note" role="alert">
            <p>
              {t(
                'lumen.experience.loadFailed',
                'Could not load server experience profiles. Retry before editing profiles so existing assignments are not lost.'
              )}
            </p>
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              onClick={retryExperienceConfig}
            >
              {admin('tryAgain', 'Try again')}
            </button>
          </div>
        )}

        <Section
          id="signin-media-server"
          title={admin('signInSection', 'Sign-in and media server')}
        >
          <div className="setlist">
            <SettingRow
              id="lumen-media-server"
              field
              registryId="admin-lumen-signin-server"
              label={admin('mediaServer', 'Media server')}
              help={admin(
                'mediaServerHelp',
                'Names in every label and the sign-in button. SeerrNG reports {server}.',
                {
                  server:
                    mediaServer().source === 'seerrng'
                      ? mediaServer().product
                      : 'its own server',
                }
              )}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-select"
                  aria-label={admin('mediaServer', 'Media server')}
                  value={cfg.mediaServer || 'auto'}
                  onChange={(e) =>
                    setTop(
                      'mediaServer',
                      e.target.value === 'auto' ? undefined : e.target.value
                    )
                  }
                >
                  <option value="auto">
                    {admin('followSeerr', 'Follow SeerrNG')}
                  </option>
                  <option value="plex">Plex</option>
                  <option value="jellyfin">Jellyfin</option>
                  <option value="emby">Emby</option>
                </select>
              )}
            </SettingRow>
            <SettingRow
              id="lumen-media-server-name"
              field
              registryId="admin-lumen-signin-server"
              label={admin('mediaServerName', 'Media server name')}
              help={admin(
                'mediaServerNameHelp',
                'Replaces “{product}” everywhere: “On …”, “Watch on …”, filters and sign-in. Leave empty to keep it.',
                { product: mediaServer().product }
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  aria-label={admin('mediaServerName', 'Media server name')}
                  placeholder={mediaServer().product}
                  value={(cfg.mediaServerName as string) || ''}
                  onChange={(e) => setTop('mediaServerName', e.target.value)}
                />
              )}
            </SettingRow>
            <SettingRow
              id="lumen-login-style"
              field
              helpId="admin-lumen-login-style"
              label={admin('signInPage', 'Sign-in page')}
              help={admin(
                'signInHelp',
                'Jellyfin and Emby: show the username and password boxes straight away, without naming the media server. With buttons, each device opens the way it last signed in.'
              )}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-select"
                  aria-label={admin('signInPage', 'Sign-in page')}
                  value={cfg.loginStyle || 'buttons'}
                  onChange={(e) =>
                    setTop(
                      'loginStyle',
                      e.target.value === 'buttons' ? undefined : e.target.value
                    )
                  }
                >
                  <option value="buttons">
                    {admin('signInButtons', 'Buttons (Continue with …)')}
                  </option>
                  <option value="form">
                    {admin('signInForm', 'Username and password form')}
                  </option>
                </select>
              )}
            </SettingRow>
            <SettingRow
              id="lumen-login-full-seerr"
              registryId="admin-lumen-login-full-seerr"
              label={admin('showFullSeerr', 'Show Open Full SeerrNG')}
              help={admin(
                'showFullSeerrHelp',
                'Shows a button on the sign-in page that opens full SeerrNG. Turn it off to keep people in Lumen.'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  type="checkbox"
                  aria-label={admin('showFullSeerr', 'Show Open Full SeerrNG')}
                  checked={cfg.loginFullSeerr !== false}
                  onChange={(e) =>
                    setTop(
                      'loginFullSeerr',
                      e.target.checked ? undefined : false
                    )
                  }
                />
              )}
            </SettingRow>
            <SettingRow
              id="lumen-seerr-public-url"
              field
              helpId="admin-lumen-seerr-url"
              label={admin('fullSeerrAddress', 'Full SeerrNG address')}
              help={admin(
                'fullSeerrAddressHelp',
                'Where “Open full SeerrNG” goes'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  aria-label={admin('fullSeerrAddress', 'Full SeerrNG address')}
                  placeholder="https://seerr.example.com"
                  value={(cfg.seerrPublicUrl as string) || ''}
                  onChange={(e) => setTop('seerrPublicUrl', e.target.value)}
                />
              )}
            </SettingRow>
            <SettingRow
              id="lumen-audiobookshelf-url"
              field
              helpId="admin-lumen-audiobookshelf-url"
              label={admin('audiobookshelfAddress', 'Audiobookshelf address')}
              help={admin(
                'audiobookshelfAddressHelp',
                'Where “Listen in Audiobookshelf” goes'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  aria-label={admin(
                    'audiobookshelfAddress',
                    'Audiobookshelf address'
                  )}
                  placeholder="https://books.example.com"
                  value={(cfg.audiobookshelfUrl as string) || ''}
                  onChange={(e) => setTop('audiobookshelfUrl', e.target.value)}
                />
              )}
            </SettingRow>
            <SettingRow
              id="lumen-kavita-url"
              field
              helpId="admin-lumen-kavita-url"
              label={admin('kavitaAddress', 'Kavita address')}
              help={admin(
                'kavitaAddressHelp',
                'Where “Read in Kavita” goes. Leave empty to use SeerrNG’s Kavita address'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  aria-label={admin('kavitaAddress', 'Kavita address')}
                  placeholder="https://manga.example.com"
                  value={(cfg.kavitaUrl as string) || ''}
                  onChange={(e) => setTop('kavitaUrl', e.target.value)}
                />
              )}
            </SettingRow>
          </div>
          <RelatedSettingFooter
            links={[
              {
                label: admin('generalSettingsLink', 'General Settings'),
                to: '/admin/general#lock-lumen-for-non-admins',
              },
              {
                label: admin('signInMethodsLink', 'Sign-In Methods'),
                to: '/admin/general#local-login',
              },
              {
                label: admin('requestDefaultsLink', 'Request Defaults'),
                to: '/admin/requests#instance-request-settings',
              },
            ]}
          />
        </Section>

        <Section
          id="branding"
          title={admin('brandingSection', 'Logo and tab icon')}
        >
          {missingBranding.length > 0 && (
            <p className="note" role="status">
              {admin('missingBrandingPrefix', 'Upload the companion')}{' '}
              {missingBranding
                .map((kind) =>
                  kind === 'icon'
                    ? admin('tabIcon', 'tab icon')
                    : admin('logo', 'logo')
                )
                .join(' and ')}{' '}
              {admin(
                'missingBrandingSuffix',
                'as PNG, JPEG, or WebP before saving.'
              )}
            </p>
          )}
          <div className="setlist">
            <SettingRow
              id="lumen-branding-name"
              field
              helpId="admin-lumen-branding-name"
              label={admin('name', 'Name')}
              help={admin(
                'nameHelp',
                'Next to the logo and in the browser tab. Leave empty to hide the text.'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  aria-label={admin('name', 'Name')}
                  placeholder="SeerrNG"
                  value={cfg.branding?.name ?? ''}
                  onChange={(e) => setBrand('name', e.target.value)}
                />
              )}
            </SettingRow>
            <SettingRow
              id="lumen-branding-logo"
              field
              helpId="admin-lumen-branding-logo"
              label={admin('logo', 'Logo')}
              help={
                saveState?.canSave
                  ? admin(
                      'logoUploadHelp',
                      'Square image: upload one, or an address such as /branding/logo.png or https://…'
                    )
                  : admin(
                      'logoManualHelp',
                      'Square image, e.g. /branding/logo.png (mount a branding folder) or an https address'
                    )
              }
            >
              {(controlId) => (
                <>
                  <input
                    id={controlId}
                    className="cfg-input"
                    aria-label={admin('logoAddress', 'Logo address')}
                    placeholder="/branding/logo.png"
                    value={cfg.branding?.logo ?? ''}
                    onChange={(e) => setBrand('logo', e.target.value)}
                  />
                  <Upload
                    kind="logo"
                    ready={canWrite && !saving && !importing}
                    uploading={uploading}
                    onFile={onFile}
                  />
                </>
              )}
            </SettingRow>
            <SettingRow
              id="lumen-branding-icon"
              field
              helpId="admin-lumen-branding-icon"
              label={admin('tabIcon', 'Tab icon')}
              help={
                saveState?.canSave
                  ? embedded
                    ? admin(
                        'iconUploadEmbedded',
                        'Square PNG, JPEG or WebP: upload one, or use an image address'
                      )
                    : admin(
                        'iconUploadCompanion',
                        'Square PNG or SVG: upload one, or an address such as /branding/icon.png'
                      )
                  : admin(
                      'iconManualHelp',
                      'PNG or SVG, e.g. /branding/icon.png'
                    )
              }
            >
              {(controlId) => (
                <>
                  <input
                    id={controlId}
                    className="cfg-input"
                    aria-label={admin('tabIconAddress', 'Tab icon address')}
                    placeholder="/branding/icon.png"
                    value={cfg.branding?.icon ?? ''}
                    onChange={(e) => setBrand('icon', e.target.value)}
                  />
                  {cfg.branding?.icon && (
                    <img className="cfg-icon" src={cfg.branding.icon} alt="" />
                  )}
                  <Upload
                    kind="icon"
                    ready={canWrite && !saving && !importing}
                    uploading={uploading}
                    onFile={onFile}
                  />
                </>
              )}
            </SettingRow>
            <SettingRow
              id="lumen-branding-shape"
              field
              helpId="admin-lumen-branding-shape"
              label={admin('logoShape', 'Logo shape')}
              help={admin(
                'logoShapeHelp',
                'How the logo is framed next to the name. “As uploaded” keeps the file as it is: transparent, uncropped and as wide as it is.'
              )}
            >
              <div
                className="seg"
                role="group"
                aria-label={admin('logoShape', 'Logo shape')}
              >
                {(
                  [
                    ['rounded', 'roundedSquare'],
                    ['circle', 'circle'],
                    ['raw', 'asUploaded'],
                  ] as [LogoShape, string][]
                ).map(([v, t]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={shape === v}
                    onClick={() => setBrand('logoShape', v)}
                  >
                    {admin(
                      `shape.${t}`,
                      t === 'roundedSquare'
                        ? 'Rounded square'
                        : t === 'circle'
                          ? 'Circle'
                          : 'As uploaded'
                    )}
                  </button>
                ))}
              </div>
            </SettingRow>
            {(
              [
                ['color', admin('nameColor', 'Name Color'), '#ffffff'],
                [
                  'accentColor',
                  admin('nameAccentColor', 'Accent Color'),
                  '#a78bfa',
                ],
                ['accentText', admin('nameAccentText', 'Accent Text'), ''],
              ] as const
            ).map(([key, label, placeholder]) => (
              <SettingRow
                key={key}
                id={`lumen-branding-name-${key}`}
                field
                label={label}
                help={
                  key === 'accentText'
                    ? admin(
                        'nameAccentTextHelp',
                        'The part of the display name to show in the accent color.'
                      )
                    : admin(
                        'nameColorHelp',
                        'Enter a six-digit hex color, or leave blank to use the default.'
                      )
                }
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    placeholder={placeholder}
                    maxLength={key === 'accentText' ? 60 : 7}
                    pattern={
                      key === 'accentText' ? undefined : '#[0-9a-fA-F]{6}'
                    }
                    value={cfg.branding?.nameStyle?.[key] ?? ''}
                    onChange={(e) =>
                      setNameStyle({ [key]: e.target.value || undefined })
                    }
                  />
                )}
              </SettingRow>
            ))}
            <SettingRow
              id="lumen-branding-name-weight"
              field
              label={admin('nameWeight', 'Name Weight')}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-input"
                  value={cfg.branding?.nameStyle?.weight ?? ''}
                  onChange={(e) => {
                    const weight = Number(e.target.value);
                    setNameStyle({
                      weight:
                        weight === 400 || weight === 600 || weight === 800
                          ? weight
                          : undefined,
                    });
                  }}
                >
                  <option value="">
                    {admin('nameStyleDefault', 'Default')}
                  </option>
                  <option value="400">
                    {admin('nameWeightRegular', 'Regular')}
                  </option>
                  <option value="600">
                    {admin('nameWeightSemibold', 'Semibold')}
                  </option>
                  <option value="800">{admin('nameWeightBold', 'Bold')}</option>
                </select>
              )}
            </SettingRow>
            <SettingRow
              id="lumen-branding-name-size"
              field
              label={admin('nameSize', 'Name Size')}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-input"
                  value={cfg.branding?.nameStyle?.size ?? ''}
                  onChange={(e) => {
                    const size = Number(e.target.value);
                    setNameStyle({
                      size:
                        size === 14 ||
                        size === 16 ||
                        size === 18 ||
                        size === 20 ||
                        size === 22
                          ? size
                          : undefined,
                    });
                  }}
                >
                  <option value="">
                    {admin('nameStyleDefault', 'Default')}
                  </option>
                  {[14, 16, 18, 20, 22].map((size) => (
                    <option key={size} value={size}>
                      {size} px
                    </option>
                  ))}
                </select>
              )}
            </SettingRow>
            <SettingRow
              helpId="admin-lumen-branding-preview"
              label={admin('preview', 'Preview')}
            >
              <span
                className="brand cfg-preview"
                aria-label={admin('logoPreview', 'Logo preview')}
              >
                <BrandMark branding={resolveSite(cfg, pub)} />
              </span>
              {cfg.branding?.nameStyle && (
                <button
                  className="btn btn-tonal"
                  type="button"
                  onClick={() => setNameStyle()}
                >
                  {admin('nameStyleReset', 'Reset Name Styling')}
                </button>
              )}
            </SettingRow>
          </div>
        </Section>

        {embedded && (
          <Section
            id="native-branding"
            title={admin('nativeBranding', 'Native Branding')}
          >
            <div className="setlist">
              <SettingRow
                id="lumen-native-branding"
                field
                label={admin('nativeBrandingMode', 'Native Branding Source')}
                help={admin(
                  'nativeBrandingHelp',
                  'Apply branding to the native sidebar, sign-in page, and browser tab. Shared branding uses images uploaded to this server from Lumen.'
                )}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-input"
                    value={cfg.nativeBranding?.mode ?? ''}
                    onChange={(event) => {
                      const mode = event.target.value;
                      setCfg((c) => {
                        const next = { ...c };
                        if (mode === 'shared' || mode === 'custom')
                          next.nativeBranding = { ...c.nativeBranding, mode };
                        else delete next.nativeBranding;
                        return next;
                      });
                    }}
                  >
                    <option value="">
                      {admin('nativeBrandingDefault', 'Official Branding')}
                    </option>
                    <option value="shared">
                      {admin('nativeBrandingShared', 'Share Lumen Branding')}
                    </option>
                    <option value="custom">
                      {admin('nativeBrandingCustom', 'Use Separate Images')}
                    </option>
                  </select>
                )}
              </SettingRow>
              {cfg.nativeBranding?.mode &&
                (['logo', 'icon'] as const).map((kind) => {
                  const custom = cfg.nativeBranding?.mode === 'custom';
                  const source = custom ? cfg.nativeBranding : cfg.branding;
                  const asset = source?.[kind];
                  const uploaded =
                    !!asset &&
                    asset.startsWith(`/api/v1/lumen/branding/${kind}-`);
                  return (
                    <SettingRow
                      key={kind}
                      label={
                        kind === 'logo'
                          ? admin('nativeBrandingLogo', 'Native Logo')
                          : admin('nativeBrandingIcon', 'Native Icon')
                      }
                    >
                      {uploaded && (
                        <span className="brand cfg-preview">
                          <img
                            className={`mark mark-img mark-${kind === 'logo' ? 'raw' : 'rounded'}`}
                            src={asset}
                            alt=""
                          />
                        </span>
                      )}
                      {custom && (
                        <Upload
                          native
                          kind={kind}
                          ready={canWrite && !saving && !importing}
                          uploading={uploading}
                          onFile={(asset, file) =>
                            void upload(asset, file, true)
                          }
                        />
                      )}
                      {custom && uploaded && (
                        <button
                          className="btn btn-tonal btn-sm"
                          type="button"
                          onClick={() =>
                            setCfg((c) => {
                              if (!c.nativeBranding) return c;
                              const nativeBranding = { ...c.nativeBranding };
                              delete nativeBranding[kind];
                              return { ...c, nativeBranding };
                            })
                          }
                        >
                          {admin('nativeBrandingResetImage', 'Reset Image')}
                        </button>
                      )}
                    </SettingRow>
                  );
                })}
            </div>
          </Section>
        )}

        <Section
          id="experience-profiles"
          title={t('lumen.experience.sectionTitle', 'Experience profiles')}
        >
          <div className="setlist">
            <SettingRow
              label={t('lumen.admin.animeShortcut', 'Offer Anime under Series')}
              help={t(
                'lumen.admin.animeShortcutHelp',
                'Members can hide this shortcut in You. This does not change access to titles.'
              )}
              switchControl={{
                checked: cfg.animeShortcut === true,
                onToggle: () =>
                  setCfg((c) => ({
                    ...c,
                    animeShortcut: c.animeShortcut !== true,
                  })),
              }}
            />
          </div>
          <p className="note">
            {t(
              'lumen.experience.sectionHelp',
              'Choose what members see based on a profile. Administrators always see everything unless using Preview.'
            )}
          </p>
          <p className="note exp-split-note">
            {t(
              'lumen.experience.profileVsPermissionNote',
              "Profiles choose what members see. Permissions choose what they're allowed to do, like seeing other people's requests."
            )}{' '}
            <Link to="/admin/requests#default-user-permissions">
              {t(
                'lumen.adminGeneral.permissions.title',
                'Default User Permissions'
              )}
            </Link>
            {' · '}
            <Link to="/admin/users">
              {t('components.Layout.Sidebar.users', 'User List')}
            </Link>
          </p>

          {editingProfile ? (
            <div className="exp-editor-shell">
              <div className="toolbar" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => setEditingProfileId(null)}
                >
                  <Icon name="chevL" size="sm" />{' '}
                  {t(
                    'lumen.experience.backToProfiles',
                    'Back to experience profiles'
                  )}
                </button>
              </div>
              <ExperienceEditor
                mode="profile"
                profile={editingProfile}
                onChangeProfile={(updated) =>
                  setExperience((exp) => ({
                    ...exp,
                    profiles: exp.profiles.map((p) =>
                      p.id === updated.id ? updated : p
                    ),
                  }))
                }
                onPreview={() => {
                  experienceHook.startPreviewProfile(
                    editingProfile.id,
                    editingProfile
                  );
                }}
                onResetToTemplate={
                  editingProfile.basedOn
                    ? () => {
                        const templateId = editingProfile.basedOn!;
                        const def = EXPERIENCE_TEMPLATES[templateId];
                        setExperience((exp) => ({
                          ...exp,
                          profiles: exp.profiles.map((p) =>
                            p.id === editingProfile.id
                              ? {
                                  ...p,
                                  features: def.features(),
                                  settings: def.settings(),
                                }
                              : p
                          ),
                        }));
                        toast(
                          t(
                            'lumen.experience.resetDone',
                            'Reset to {template} defaults.',
                            {
                              template: t(def.nameKey, def.fallbackName),
                            }
                          )
                        );
                      }
                    : undefined
                }
              />
            </div>
          ) : (
            <>
              <div className="exp-profiles-grid">
                {effectiveExperience.profiles.map((profile) => {
                  const isDefault =
                    profile.id === effectiveExperience.defaultProfileId;
                  const count = profileUserCounts[profile.id] ?? 0;
                  const templateMeta =
                    profile.basedOn && EXPERIENCE_TEMPLATES[profile.basedOn];
                  return (
                    <article
                      key={profile.id}
                      className="exp-profile-card"
                      data-default={isDefault || undefined}
                    >
                      <div className="exp-profile-top">
                        <div>
                          <h3>{profile.name}</h3>
                          <div className="exp-profile-meta">
                            <span>
                              {templateMeta
                                ? t(
                                    'lumen.experience.basedOn',
                                    'Based on {template}',
                                    {
                                      template: t(
                                        templateMeta.nameKey,
                                        templateMeta.fallbackName
                                      ),
                                    }
                                  )
                                : t('lumen.experience.customBase', 'Custom')}
                            </span>
                            <span>
                              {t(
                                count === 1
                                  ? 'lumen.experience.onePerson'
                                  : 'lumen.experience.peopleCount',
                                count === 1 ? '1 person' : '{count} people',
                                { count }
                              )}
                            </span>
                          </div>
                        </div>
                        {isDefault && (
                          <span className="pill exp-default-badge">
                            {t(
                              'lumen.experience.defaultBadge',
                              'Default for everyone'
                            )}
                          </span>
                        )}
                      </div>
                      <div className="exp-profile-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => setEditingProfileId(profile.id)}
                        >
                          {t('lumen.experience.edit', 'Edit')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-tonal btn-sm"
                          onClick={() => {
                            experienceHook.startPreviewProfile(
                              profile.id,
                              profile
                            );
                          }}
                        >
                          {t(
                            'lumen.experience.previewAs',
                            'Preview as {name}',
                            { name: profile.name }
                          )}
                        </button>
                        {!isDefault && (
                          <button
                            type="button"
                            className="btn btn-quiet btn-sm"
                            onClick={() =>
                              setExperience((exp) => ({
                                ...exp,
                                defaultProfileId: profile.id,
                              }))
                            }
                          >
                            {t('lumen.experience.makeDefault', 'Make default')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          onClick={() => {
                            setProfileNameInput(profile.name);
                            setProfilePrompt({
                              kind: 'rename',
                              profileId: profile.id,
                            });
                          }}
                        >
                          {t('lumen.experience.rename', 'Rename')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          disabled={
                            effectiveExperience.profiles.length >=
                            EXPERIENCE_LIMITS.maxProfiles
                          }
                          onClick={() => {
                            setProfileNameInput(
                              t('lumen.experience.copyName', '{name} Copy', {
                                name: profile.name,
                              }).slice(0, EXPERIENCE_LIMITS.maxNameLength)
                            );
                            setProfilePrompt({
                              kind: 'duplicate',
                              profileId: profile.id,
                            });
                          }}
                        >
                          {t('lumen.experience.duplicate', 'Duplicate')}
                        </button>
                        {effectiveExperience.profiles.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-quiet btn-sm"
                            onClick={() => {
                              const fallbackTarget =
                                effectiveExperience.profiles.find(
                                  (p) =>
                                    p.id !== profile.id &&
                                    p.id ===
                                      effectiveExperience.defaultProfileId
                                ) ??
                                effectiveExperience.profiles.find(
                                  (p) => p.id !== profile.id
                                );
                              setDeleteMoveTargetId(fallbackTarget?.id ?? '');
                              setDeleteTarget(profile);
                            }}
                          >
                            {t('lumen.experience.delete', 'Delete')}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="exp-templates-block">
                <h3>
                  {t('lumen.experience.templatesHeading', 'Built-in templates')}
                </h3>
                <p className="note">
                  {t(
                    'lumen.experience.templatesHelp',
                    'Templates cannot be edited directly. Use one as a starting point to create your own profile.'
                  )}
                </p>
                <div className="exp-profiles-grid">
                  {TEMPLATE_ORDER.map((templateId) => {
                    const tpl = EXPERIENCE_TEMPLATES[templateId];
                    const tplName = t(tpl.nameKey, tpl.fallbackName);
                    return (
                      <article key={templateId} className="exp-template-card">
                        <h4>{tplName}</h4>
                        <p className="note">
                          {t(tpl.descriptionKey, tpl.fallbackDescription)}
                        </p>
                        <div className="exp-profile-actions">
                          <button
                            type="button"
                            className="btn btn-tonal btn-sm"
                            disabled={
                              effectiveExperience.profiles.length >=
                              EXPERIENCE_LIMITS.maxProfiles
                            }
                            onClick={() => {
                              setProfileNameInput(
                                tplName.slice(
                                  0,
                                  EXPERIENCE_LIMITS.maxNameLength
                                )
                              );
                              setProfilePrompt({
                                kind: 'fromTemplate',
                                templateId,
                              });
                            }}
                          >
                            {t(
                              'lumen.experience.useAsStartingPoint',
                              'Use as starting point'
                            )}
                          </button>
                          <button
                            type="button"
                            className="btn btn-quiet btn-sm"
                            onClick={() => {
                              experienceHook.startPreviewTemplate(templateId);
                            }}
                          >
                            {t(
                              'lumen.experience.previewAs',
                              'Preview as {name}',
                              { name: tplName }
                            )}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </Section>

        <Section
          id="music-apps"
          title={admin('musicAppsTitle', 'Music apps')}
          action={
            <HelpTip
              label={admin('musicAppsTitle', 'Music apps')}
              text={admin(
                'musicAppsDetails',
                'Aurral is offered only when an Aurral service is set up, and Hearth only on Android phones. With none on, Play is off and songs keep their previews.'
              )}
            />
          }
        >
          <p className="note">
            {admin(
              'musicAppsShortHelp',
              'Choose which apps members can pick when selecting Play on music.'
            )}
          </p>
          <div className="setlist">
            {MUSIC_PLAYERS.map((app) => (
              <SettingRow
                key={app}
                helpId="admin-lumen-music-app"
                label={playerName(app, t)}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    type="checkbox"
                    aria-label={playerName(app, t)}
                    checked={musicApps.includes(app)}
                    onChange={(event) =>
                      setMusicApps(
                        event.target.checked
                          ? [...musicApps, app]
                          : musicApps.filter((value) => value !== app)
                      )
                    }
                  />
                )}
              </SettingRow>
            ))}
            {musicApps.length > 0 && (
              <SettingRow
                field
                helpId="admin-lumen-music-default"
                label={admin('musicDefaultApp', 'Default app')}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    aria-label={admin('musicDefaultApp', 'Default app')}
                    value={musicDefault}
                    onChange={(event) => setMusicDefaultApp(event.target.value)}
                  >
                    {musicApps.map((app) => (
                      <option key={app} value={app}>
                        {playerName(app, t)}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
            )}
          </div>
        </Section>

        <Section id="lumen-config-json" title="lumen-config.json">
          <div className="cfg-actions">
            <button
              className="btn btn-primary"
              onClick={save}
              disabled={
                saving ||
                importing ||
                !!uploading ||
                missingBranding.length > 0 ||
                !canWrite
              }
              title={
                !saveState?.canSave
                  ? admin(
                      'saveStorageTitle',
                      'Saving needs writable storage. See the storage message above.'
                    )
                  : !loaded
                    ? admin(
                        'saveLoadTitle',
                        'Saving waits for the current settings. See the message above.'
                      )
                    : undefined
              }
            >
              {saving
                ? admin('saving', 'Saving…')
                : admin('saveForEveryone', 'Save for everyone')}
            </button>
            <button
              className={`btn ${saveState?.canSave ? 'btn-tonal' : 'btn-primary'}`}
              onClick={download}
            >
              {admin('download', 'Download lumen-config.json')}
            </button>
            <button className="btn btn-tonal" onClick={copy}>
              {admin('copy', 'Copy')}
            </button>
            {embedded && (
              <label className="btn btn-tonal cfg-upload">
                {importing
                  ? admin('reading', 'Reading…')
                  : admin('import', 'Import lumen-config.json')}
                <input
                  type="file"
                  className="sr"
                  accept=".json,application/json"
                  aria-label={admin('import', 'Import lumen-config.json')}
                  disabled={!loaded || saving || importing || !!uploading}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void importConfig(file);
                  }}
                />
              </label>
            )}
          </div>
          <textarea
            className="cfg-json"
            dir="ltr"
            readOnly
            value={json}
            aria-label="lumen-config.json"
            rows={Math.min(30, json.split('\n').length)}
          />
        </Section>
      </FoldSections>

      {profilePrompt && (
        <ConfirmSheet
          title={
            profilePrompt.kind === 'fromTemplate'
              ? t('lumen.experience.newFromTemplateTitle', 'Create profile')
              : profilePrompt.kind === 'rename'
                ? t('lumen.experience.renameTitle', 'Rename profile')
                : t('lumen.experience.duplicateTitle', 'Duplicate profile')
          }
          body={
            profilePrompt.kind === 'fromTemplate'
              ? t(
                  'lumen.experience.newFromTemplateBody',
                  'Give the new profile a name you will recognize on the Users page.'
                )
              : profilePrompt.kind === 'rename'
                ? t(
                    'lumen.experience.renameBody',
                    'Existing member assignments stay linked to this profile.'
                  )
                : t(
                    'lumen.experience.duplicateBody',
                    'Creates an editable copy with the same settings.'
                  )
          }
          confirm={
            profilePrompt.kind === 'rename'
              ? t('lumen.experience.saveName', 'Save name')
              : t('lumen.experience.createProfile', 'Create profile')
          }
          cancel={t('lumen.experience.cancel', 'Cancel')}
          confirmDisabled={!profileNameInput.trim()}
          onClose={() => setProfilePrompt(null)}
          onConfirm={() => {
            const name = profileNameInput
              .trim()
              .slice(0, EXPERIENCE_LIMITS.maxNameLength);
            if (!name) return;
            const ids = effectiveExperience.profiles.map((p) => p.id);
            if (profilePrompt.kind === 'fromTemplate') {
              if (
                effectiveExperience.profiles.length >=
                EXPERIENCE_LIMITS.maxProfiles
              ) {
                toast(
                  t(
                    'lumen.experience.maxProfilesReached',
                    'You can create up to 50 profiles.'
                  )
                );
                return;
              }
              const created = cloneTemplateToProfile(
                profilePrompt.templateId,
                name,
                ids
              );
              setExperience((exp) => ({
                ...exp,
                profiles: [...exp.profiles, created],
              }));
              setEditingProfileId(created.id);
            } else if (profilePrompt.kind === 'rename') {
              setExperience((exp) => ({
                ...exp,
                profiles: exp.profiles.map((p) =>
                  p.id === profilePrompt.profileId ? { ...p, name } : p
                ),
              }));
            } else {
              if (
                effectiveExperience.profiles.length >=
                EXPERIENCE_LIMITS.maxProfiles
              ) {
                toast(
                  t(
                    'lumen.experience.maxProfilesReached',
                    'You can create up to 50 profiles.'
                  )
                );
                return;
              }
              const source = effectiveExperience.profiles.find(
                (p) => p.id === profilePrompt.profileId
              );
              if (source) {
                const copyProfile = duplicateExperienceProfile(
                  source,
                  name,
                  ids
                );
                setExperience((exp) => ({
                  ...exp,
                  profiles: [...exp.profiles, copyProfile],
                }));
                setEditingProfileId(copyProfile.id);
              }
            }
            setProfilePrompt(null);
          }}
        >
          <label className="sel" style={{ marginTop: 8 }}>
            <span className="lbl">
              {t('lumen.experience.profileName', 'Profile name')}
            </span>
            <input
              type="text"
              className="cfg-input"
              maxLength={60}
              value={profileNameInput}
              onChange={(e) => setProfileNameInput(e.target.value)}
            />
          </label>
        </ConfirmSheet>
      )}

      {deleteTarget && (
        <ConfirmSheet
          title={t('lumen.experience.deleteTitle', 'Delete {name}?', {
            name: deleteTarget.name,
          })}
          body={
            (profileUserCounts[deleteTarget.id] ?? 0) > 0
              ? t(
                  'lumen.experience.deleteMoveBody',
                  '{count} people currently use {name}. Choose which profile they move to first.',
                  {
                    count: profileUserCounts[deleteTarget.id] ?? 0,
                    name: deleteTarget.name,
                  }
                )
              : t(
                  'lumen.experience.deleteEmptyBody',
                  'This removes {name} from Lumen.',
                  { name: deleteTarget.name }
                )
          }
          confirm={t('lumen.experience.delete', 'Delete')}
          cancel={t('lumen.experience.cancel', 'Cancel')}
          confirmDisabled={
            effectiveExperience.profiles.length <= 1 ||
            ((profileUserCounts[deleteTarget.id] ?? 0) > 0 &&
              !deleteMoveTargetId)
          }
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            const remaining = effectiveExperience.profiles.filter(
              (p) => p.id !== deleteTarget.id
            );
            if (!remaining.length) return;
            const moveId = remaining.some((p) => p.id === deleteMoveTargetId)
              ? deleteMoveTargetId
              : remaining[0].id;
            setExperience((exp) => {
              const nextAssignments = { ...exp.assignments };
              for (const [uid, entry] of Object.entries(nextAssignments)) {
                if (entry.profileId === deleteTarget.id) {
                  nextAssignments[uid] = { ...entry, profileId: moveId };
                }
              }
              return {
                profiles: exp.profiles.filter((p) => p.id !== deleteTarget.id),
                defaultProfileId:
                  exp.defaultProfileId === deleteTarget.id
                    ? moveId
                    : exp.defaultProfileId,
                assignments: nextAssignments,
              };
            });
            if (editingProfileId === deleteTarget.id) setEditingProfileId(null);
            setDeleteTarget(null);
          }}
        >
          {(profileUserCounts[deleteTarget.id] ?? 0) > 0 && (
            <label className="sel" style={{ marginTop: 8 }}>
              <span className="lbl">
                {t('lumen.experience.movePeopleTo', 'Move people to')}
              </span>
              <select
                className="cfg-select"
                value={deleteMoveTargetId}
                onChange={(e) => setDeleteMoveTargetId(e.target.value)}
              >
                {effectiveExperience.profiles
                  .filter((p) => p.id !== deleteTarget.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </ConfirmSheet>
      )}
    </>
  );
}
