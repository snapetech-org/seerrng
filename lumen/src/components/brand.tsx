import { site, type BrandNameStyle, type Site } from '../mediaServer';

// the logo + name in the sidebar and on the sign-in page (admins can swap both)
export function BrandMark({ branding = site() }: { branding?: Site }) {
  const s = branding;
  return (
    <>
      {s.logo ? (
        <img
          className={`mark mark-img mark-${s.logoShape}`}
          src={s.logo}
          alt={s.name ? '' : 'SeerrNG'}
        />
      ) : (
        // a picture per theme and place, chosen in app-react.css
        <span
          className="mark mark-own"
          role="img"
          aria-label="SeerrNG"
          aria-hidden={s.name ? true : undefined}
        />
      )}
      {s.name && <BrandName name={s.name} appearance={s.nameStyle} />}
    </>
  );
}
function BrandName({
  name,
  appearance,
}: {
  name: string;
  appearance?: BrandNameStyle;
}) {
  if (!appearance) return name;

  const { color, accentColor, accentText, weight, size } = appearance;
  const accentStart =
    accentColor && accentText ? name.lastIndexOf(accentText) : -1;
  const accentEnd = accentStart + (accentText?.length ?? 0);

  return (
    <span
      className="brand-name"
      style={{ color, fontWeight: weight, fontSize: size }}
    >
      {accentStart < 0 ? (
        name
      ) : (
        <>
          {name.slice(0, accentStart)}
          <span style={{ color: accentColor }}>
            {name.slice(accentStart, accentEnd)}
          </span>
          {name.slice(accentEnd)}
        </>
      )}
    </span>
  );
}

export const brandName = () => site().name || 'SeerrNG';
