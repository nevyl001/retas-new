import React from "react";

export const PagosHeader: React.FC<{ homeHref: string }> = ({ homeHref }) => (
  <header className="pagos-header">
    <div className="pagos-header__inner">
      <a className="pagos-brand" href={homeHref}>
        <img src="/logo-riviera.png" alt="" width={32} height={32} />
        <span>RIVIERA OPEN</span>
      </a>
      <p className="pagos-clip-badge">
        <span className="pagos-clip-badge__dot" aria-hidden="true" />
        CLIP OFICIAL
      </p>
    </div>
  </header>
);
