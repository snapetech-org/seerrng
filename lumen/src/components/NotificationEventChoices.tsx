import { useAuth } from '../auth';
import { useExtras } from '../extras';
import { useLumenLocale } from '../i18n';
import { SettingRow } from './SettingRow';

const PERM_ADMIN = 2n;
const PERM_MANAGE_REQUESTS = 16n;
const PERM_MANAGE_ISSUES = 1048576n;
const PERM_VIEW_ISSUES = 2097152n;
const PERM_CREATE_ISSUES = 4194304n;
const PERM_AUTO_REQUEST_ANY =
  8388608n |
  16777216n |
  33554432n |
  8589934592n |
  68719476736n |
  549755813888n |
  4398046511104n;

const hasAnyPerm = (permissions: number | undefined, mask: bigint): boolean =>
  typeof permissions === 'number' &&
  Number.isSafeInteger(permissions) &&
  permissions >= 0 &&
  (BigInt(permissions) & (PERM_ADMIN | mask)) !== 0n;

function canSeeNotificationEvent(
  bit: number,
  permissions: number | undefined,
  gamesEnabled: boolean
): boolean {
  if (typeof permissions !== 'number' || !Number.isSafeInteger(permissions)) {
    return true;
  }
  if ((BigInt(permissions) & PERM_ADMIN) !== 0n) return true;
  switch (bit) {
    case 2: // MEDIA_PENDING
    case 16: // MEDIA_FAILED
    case 128: // MEDIA_AUTO_APPROVED
    case 8192: // SOFTWARE_AVAILABLE
    case 32768: // MEDIA_PENDING_UPDATED
      return hasAnyPerm(permissions, PERM_MANAGE_REQUESTS);
    case 256: // ISSUE_CREATED
      return hasAnyPerm(permissions, PERM_MANAGE_ISSUES);
    case 512: // ISSUE_COMMENT
    case 1024: // ISSUE_RESOLVED
    case 2048: // ISSUE_REOPENED
      return hasAnyPerm(
        permissions,
        PERM_MANAGE_ISSUES | PERM_VIEW_ISSUES | PERM_CREATE_ISSUES
      );
    case 4096: // MEDIA_AUTO_REQUESTED
      return hasAnyPerm(permissions, PERM_AUTO_REQUEST_ANY);
    case 16384: // SOFTWARE_STATUS
      return hasAnyPerm(permissions, PERM_MANAGE_REQUESTS) || gamesEnabled;
    default:
      return true;
  }
}

const notificationEvents = [
  [
    2,
    'components.NotificationTypeSelector.mediarequested',
    'Request awaiting approval',
  ],
  [4, 'components.NotificationTypeSelector.mediaapproved', 'Request approved'],
  [8, 'components.NotificationTypeSelector.mediaavailable', 'Media available'],
  [16, 'components.NotificationTypeSelector.mediafailed', 'Request failed'],
  [64, 'components.NotificationTypeSelector.mediadeclined', 'Request declined'],
  [
    128,
    'components.NotificationTypeSelector.mediaAutoApproved',
    'Request automatically approved',
  ],
  [256, 'components.NotificationTypeSelector.issuecreated', 'Issue reported'],
  [
    512,
    'components.NotificationTypeSelector.issuecomment',
    'Issue comment added',
  ],
  [1024, 'components.NotificationTypeSelector.issueresolved', 'Issue resolved'],
  [2048, 'components.NotificationTypeSelector.issuereopened', 'Issue reopened'],
  [
    4096,
    'components.NotificationTypeSelector.mediaautorequested',
    'Media automatically requested',
  ],
  [
    8192,
    'components.NotificationTypeSelector.softwareavailable',
    'Software available',
  ],
  [
    16384,
    'components.NotificationTypeSelector.softwareStatus',
    'Software request status changed',
  ],
  [
    32768,
    'components.NotificationTypeSelector.mediaPendingUpdated',
    'Pending request updated',
  ],
] as const;

export const defaultMask = 65534; // Native default includes all current bits and the test bit.

export function EventChoices({
  mask,
  enabledMask = defaultMask,
  disabled,
  change,
}: {
  mask: number;
  enabledMask?: number;
  disabled: boolean;
  change: (mask: number) => void;
}) {
  const { t } = useLumenLocale();
  const { user } = useAuth();
  const extras = useExtras();
  const gamesEnabled = !extras.ready || extras.enabled('game');
  return (
    <div className="setlist">
      {notificationEvents
        .filter(
          ([bit]) =>
            (enabledMask & bit) !== 0 &&
            canSeeNotificationEvent(bit, user?.permissions, gamesEnabled)
        )
        .map(([bit, key, fallback]) => (
          <SettingRow
            key={bit}
            label={t(key, fallback)}
            help={t(`${key}Description`)}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                disabled={disabled}
                checked={(BigInt(mask) & BigInt(bit)) !== 0n}
                onChange={() => change(Number(BigInt(mask) ^ BigInt(bit)))}
              />
            )}
          </SettingRow>
        ))}
    </div>
  );
}
