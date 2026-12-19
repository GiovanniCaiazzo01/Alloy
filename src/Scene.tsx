import { useState, type CSSProperties } from "react";
import { ArrowRight, Orbit, Search, Check } from "lucide-react";
import { brand, color, type Theme } from "./model";

function Landscape({ ink }: { ink: string }) {
  return (
    <svg
      className="landscape"
      viewBox="0 0 480 156"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor={ink} />
          <stop offset="1" stopColor="#fff4dd" />
        </linearGradient>
        <filter id="grain">
          <feTurbulence
            baseFrequency=".67"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <rect width="480" height="156" fill="url(#sky)" />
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
        filter="url(#grain)"
        opacity=".23"
        style={{ mixBlendMode: "multiply" }}
      />
    </svg>
  );
}

export default function Scene({
  t,
  scene,
  inspect,
  pick,
}: {
  t: Theme;
  scene: string;
  inspect: boolean;
  pick: (key: string) => void;
}) {
  const [done, set] = useState(false);
  const [query, search] = useState("");
  const get = (k: string, f: string) => color(t, k) || f;
  const ink = get(brand, "#ffc404"),
    paper = get("background-neutral-primary", "#fff"),
    fg = get("text-neutral-primary", "#18181b");
  const text = (key: string): CSSProperties => {
    const token = t.typography[key];
    return token
      ? {
          fontSize: token.size,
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
          <Orbit size={23} /> Meridian
        </strong>
        <h2 style={text("title-large")}>
          <button disabled={!inspect} onClick={() => pick("type:title-large")}>
            {title}
          </button>
        </h2>
        {auth ? (
          <>
            <p style={text("caption")}>Log in to your Meridian workspace.</p>
            <label>
              Email address
              <input
                style={field}
                placeholder="you@company.com"
                type="email"
                autoComplete="off"
              />
            </label>
            <label>
              Password
              <input
                style={field}
                placeholder="••••••••"
                type="password"
                autoComplete="new-password"
              />
            </label>
          </>
        ) : scene === "Dashboard" ? (
          <>
            <p style={text("body")}>Monthly revenue</p>
            <strong style={text("display-small")}>$48,290</strong>
            <div className="bars">
              {[22, 57, 38, 61, 44, 75, 78, 67, 81, 98].map((n, i) => (
                <i key={i} style={{ height: n + "%", background: ink }} />
              ))}
            </div>
          </>
        ) : scene === "Marketing" ? (
          <p style={text("body")}>
            A quieter place to plan your next adventure. Keep routes, ideas and
            field notes together.
          </p>
        ) : (
          <>
            <label>
              <Search size={16} /> Search
              <input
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
              .filter((x) => x.toLowerCase().includes(query.toLowerCase()))
              .map((x) => (
                <button key={x} className="command" onClick={() => search(x)}>
                  {x}
                </button>
              ))}
          </>
        )}
        <button
          data-role={brand}
          className="cta"
          style={{ background: ink, color: get("text-brand-primary", "#111") }}
          onClick={() => act(brand)}
        >
          {done && !inspect ? (
            <>
              <Check />
              Done
            </>
          ) : (
            <>
              {label}
              <ArrowRight size={17} />
            </>
          )}
        </button>
        {auth && (
          <div className="signup">
            New to Meridian?{" "}
            <button onClick={() => act("text-neutral-primary")}>
              Create account
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
