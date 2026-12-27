import { useText, useTranslate } from "./language";
import { useId, useState, type CSSProperties } from "react";
import { IconArrowRight, IconOrbit, IconSearch, IconCheck } from "@tabler/icons-react";
import { RouteCard } from "./RouteCard";
import { brand, color, previewSize, type Theme } from "./model";

function Landscape({ ink }: { ink: string }) {
  const id = useId();
  return (
    <svg
      className="landscape"
      viewBox="0 0 480 156"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id+"sky"} x2="0" y2="1">
          <stop stopColor={ink} />
          <stop offset="1" stopColor="#fff4dd" />
        </linearGradient>
        <filter id={id+"grain"}>
          <feTurbulence
            baseFrequency=".67"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <rect width="480" height="156" fill={`url(#${id}sky)`} />
      <circle cx="327" cy="80" r="52" fill="#fffbed" />
      {Array.from({ length: 6 }, (_, i) => (
        <path
          key={i}
          d={`M-5 ${51 + i * 13} Q 50 ${12 + i * 16} 140 ${68 + i * 10} T 300 ${83 + i * 9} T490 ${29 + i * 23} V170 H-5Z`}
          opacity={0.12 + i * 0.09}
          fill="#482811"
        />
      ))}
      <path
        d="M-5 75 Q50 75 140 123 T350 110 Q440 63 490 76V170H-5Z"
        fill="#221e21"
      />
      {Array.from({ length: 33 }, (_, i) => (
        <path
          key={i}
          d={`M-5 ${75 + i * 3} Q50 ${75 + i * 3} 140 ${123 + i * 1.6} T350 ${110 + i * 2} Q440 ${63 + i * 2.7} 490 ${76 + i * 2.4}`}
          stroke={ink}
          strokeWidth=".65"
          opacity=".7"
          fill="none"
        />
      ))}
      <rect
        width="100%"
        height="100%"
        filter={`url(#${id}grain)`}
        opacity=".23"
        style={{ mixBlendMode: "multiply" }}
      />
    </svg>
  );
}

export default function Scene({
  t,
  scene,
  children,
  narrow = false,
  completed = false,
  orbit = false,
  dark = false,
  inspect,
  pick,
}: {
  t: Theme;
  scene: string;
  children?: React.ReactNode;
  narrow?: boolean;
  completed?: boolean;
  orbit?: boolean;
  /** Background of the RouteCard sample. Other scenes take it from their theme. */
  dark?: boolean;
  inspect: boolean;
  pick: (key: string) => void;
}) {
  const txt = useText();
  const tr = useTranslate();
  const [done, set] = useState(completed);
  const [query, search] = useState("");
  const get = (k: string, f: string) => color(t, k) || f;
  const ink = get(brand, "#ffc404"),
    paper = get("background-neutral-primary", "#fff"),
    fg = get("text-neutral-primary", "#18181b");
  const text = (key: string): CSSProperties => {
    const token = t.typography[key];
    return token
      ? {
          fontSize: previewSize(t, key, narrow),
          fontWeight: token.weight,
          lineHeight: token.lineHeight,
          letterSpacing: token.letterSpacing,
        }
      : {};
  };
  const field = {
    borderColor: get("border-neutral-primary", "#ddd"),
    background: paper,
    color: fg,
  };
  const examining = orbit && inspect;
  const act = (key: string) => (inspect ? pick(key) : set(!done));
  const auth = scene === "Sign in";
  const title = auth
    ? "Welcome back"
    : scene === "Dashboard"
      ? "Overview"
      : scene === "Marketing"
        ? "Find your horizon."
        : "Quick actions";
  const label = auth
    ? "Login"
    : scene === "Dashboard"
      ? "View report"
      : scene === "Marketing"
        ? "Get started"
        : "Run command";
  if (scene === "RouteCard") return (
    <article className={"sample routes " + (inspect ? "inspect" : "")} data-dark={dark || undefined}
      style={{ fontFamily: `"${t.fontFamily}",Inter,sans-serif` }}>
      <h2>{tr("Routes", "Percorsi")}</h2>
      <RouteCard t={t} variant={done ? "Saved" : "Standard"} dark={dark} act={() => act(brand)} tr={tr} />
      <RouteCard t={t} variant="Closed" dark={dark} tr={tr} />
    </article>
  );
  return (
    <article
      className={"sample " + (inspect ? "inspect" : "")}
      style={{
        background: paper,
        color: fg,
        fontFamily: `"${t.fontFamily}",Inter,sans-serif`,
      }}
    >
      {(auth || scene === "Marketing") && <Landscape ink={ink} />}
      <div className="sampleBody">
        <strong className="row">
          <IconOrbit size={23} /> Meridian
        </strong>
        <h2 style={text("title-large")}>
          <button disabled={!inspect} onClick={() => pick("type:title-large")}>
            {txt(title)}
          </button>
        </h2>
        {auth ? (
          <>
            <p style={text("caption")}>{txt("Log in to your Meridian workspace.")}</p>
            <label>
              {txt("Email address")}
              <input
                readOnly={examining}
                onClick={examining ? () => pick("border-neutral-primary") : undefined}
                style={field}
                placeholder="you@company.com"
                type="email"
                autoComplete="off"
              />
            </label>
            <label>
              Password
              <input
                readOnly={examining}
                onClick={examining ? () => pick("border-neutral-primary") : undefined}
                style={field}
                placeholder="••••••••"
                type="password"
                autoComplete="new-password"
              />
            </label>
          </>
        ) : scene === "Dashboard" ? (
          <>
            <p style={text("body")}>{txt("Monthly revenue")}</p>
            <strong style={text("display-small")}>$48,290</strong>
            <div className="bars">
              {[22, 57, 38, 61, 44, 75, 78, 67, 81, 98].map((n, i) => (
                <i key={i} style={{ height: n + "%", background: ink }} />
              ))}
            </div>
          </>
        ) : scene === "Marketing" ? (
          <p style={text("body")}>
            {txt("A quieter place to plan your next adventure. Keep routes, ideas and field notes together.")}
          </p>
        ) : (
          <>
            <label>
              <IconSearch size={16} /> {txt("Search")}
              <input
                readOnly={examining}
                onClick={examining ? () => pick("border-neutral-primary") : undefined}
                style={field}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {[
              "New document",
              "Open workspace",
              "Invite member",
              "Manage account",
            ]
              .map(txt)
              .filter((x) => x.toLowerCase().includes(query.toLowerCase()))
              .map((x) => (
                <button key={x} className="command" onClick={() => examining ? pick("text-neutral-primary") : search(x)}>
                  {x}
                </button>
              ))}
          </>
        )}
        {children}
        <button
          data-role={brand}
          className="cta"
          style={{ background: ink, color: get("text-brand-primary", "#111") }}
          onClick={() => act(brand)}
        >
          {done && (!inspect || orbit) ? (
            <>
              <IconCheck />
              {txt("Done")}
            </>
          ) : (
            <>
              {txt(label)}
              <IconArrowRight size={17} />
            </>
          )}
        </button>
        {auth && (
          <div className="signup">
            {txt("New to Meridian?")}{" "}
            <button onClick={() => act("text-neutral-primary")}>
              {txt("Create account")}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
