import { Fragment, useState } from 'react';
import {
  BookOpenText,
  ChevronRight,
  Layers,
  Lightbulb,
  MoveRight,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import type {
  BreakerRuleView,
  FirewallOverrideView,
  RoleState,
  ShardRuleView,
} from '../../shared/types';

const CLUSTER_TIERS = ['PROD-EU', 'PROD-AP', 'STAGING'] as const;
const PORT_ORDER = [
  { port: 22, name: 'SSH' },
  { port: 80, name: 'HTTP' },
  { port: 443, name: 'HTTPS' },
  { port: 5432, name: 'PostgreSQL' },
] as const;

function ManualHelper({ children, amber = true }: { children: React.ReactNode; amber?: boolean }) {
  return (
    <div className={`helper-banner ${amber ? 'amber' : ''}`}>
      <Lightbulb size={17} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

function errorKey(code: string): string {
  const match = /0x([0-9a-f]{2})/i.exec(code);
  return match ? match[1]!.toLowerCase() : 'default';
}

export function ManualView({ state }: { state: RoleState }) {
  if (state.stage === 1) return <BreakerManual state={state} />;
  if (state.stage === 2) return <FirewallManual state={state} />;
  return <RollbackManual state={state} />;
}

// ---------------------------------------------------------------------------
// Stage 1: Breaker lookup table
// ---------------------------------------------------------------------------

function BreakerManual({ state }: { state: RoleState }) {
  const panel = state.panel;
  const rules = (Array.isArray(panel.rules) ? panel.rules : []) as BreakerRuleView[];
  const errorCodes = Array.from(new Set(rules.map((rule) => rule.error_code)));
  const [filter, setFilter] = useState<string>('ALL');
  const visible = filter === 'ALL' ? rules : rules.filter((rule) => rule.error_code === filter);
  const partB = !rules.some((rule) => rule.error_code === 'ERR-0x3F' && rule.blinking_led === 'LED-1');

  return (
    <div className="section-stack">
      <ManualHelper>
        Find the rule, then read the wire’s color and pattern aloud. Never touch the controls.
      </ManualHelper>

      <section className="manual-card" aria-label="Breaker lookup table">
        <div className="manual-card-head">
          <span>
            <BookOpenText size={15} aria-hidden="true" /> BREAKER LOOKUP TABLE
          </span>
          <span className="rule-count">
            {rules.length} RULES{partB ? ' · PART B' : rules.length === 9 ? '' : ' · PART A'}
          </span>
        </div>

        <div className="filter-row" role="group" aria-label="Filter breaker rules by error code">
          <button
            type="button"
            className={`filter-chip ${filter === 'ALL' ? 'active' : ''}`}
            onClick={() => setFilter('ALL')}
            aria-pressed={filter === 'ALL'}
          >
            ALL
          </button>
          {errorCodes.map((code) => (
            <button
              key={code}
              type="button"
              className={`filter-chip ${filter === code ? 'active' : ''}`}
              onClick={() => setFilter(code)}
              aria-pressed={filter === code}
            >
              {code}
            </button>
          ))}
        </div>

        <div className="rule-list">
          {visible.map((rule) => (
            <div className="rule-row" key={`${rule.error_code}-${rule.blinking_led}`}>
              <div className="rule-cond">
                <span className={`cond-chip err err-${errorKey(rule.error_code)}`}>{rule.error_code}</span>
                <span className="cond-plus">+</span>
                <span className="cond-chip led">
                  <i className="mini-led" aria-hidden="true" /> {rule.blinking_led} blinking
                </span>
              </div>
              <div className="rule-result">
                <MoveRight size={17} aria-hidden="true" />
                <span className="cut-label">CUT</span>
                <span className={`wire-tag wire-tag-${rule.cut_wire}`}>
                  <span>{rule.cut_label}</span>
                </span>
              </div>
            </div>
          ))}
          {visible.length === 0 && <p className="manual-empty">No rules for this error code in your part.</p>}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 2: Firewall base rules + overrides
// ---------------------------------------------------------------------------

function FirewallManual({ state }: { state: RoleState }) {
  const panel = state.panel;
  const hasBase = Boolean(panel.base_rules);
  const baseRules = (panel.base_rules ?? {}) as Record<string, Record<string, boolean>>;
  const overrides = (Array.isArray(panel.overrides) ? panel.overrides : []) as FirewallOverrideView[];
  const profileLabels = (panel.profile_labels ?? {}) as Record<string, string>;
  const portLabels = (panel.port_labels ?? {}) as Record<string, string>;
  const profiles = Object.keys(baseRules);
  const [activeProfile, setActiveProfile] = useState(profiles[0] ?? 'DDOS_SPIKE');
  const row = baseRules[activeProfile] ?? {};
  const hasOverrides = overrides.length > 0;

  return (
    <div className="section-stack">
      {hasBase && !hasOverrides && (
        <ManualHelper>
          Part A holds base rules only. Ask Manual Part B for both overrides before the Operator presses Apply.
        </ManualHelper>
      )}
      {!hasBase && hasOverrides && (
        <ManualHelper>
          Part B holds overrides only. Get the base row for the incident profile from Manual Part A first.
        </ManualHelper>
      )}

      {hasBase && (
        <section className="manual-card" aria-label="Firewall base rules">
          <div className="manual-card-head">
            <span>
              <Layers size={15} aria-hidden="true" /> BASE RULES
            </span>
            <span className="rule-count">STEP 1 · PICK PROFILE</span>
          </div>

          <div className="profile-tabs" role="tablist" aria-label="Incident profile">
            {profiles.map((profile) => (
              <button
                key={profile}
                type="button"
                role="tab"
                aria-selected={activeProfile === profile}
                className={`profile-tab ${activeProfile === profile ? 'active' : ''}`}
                onClick={() => setActiveProfile(profile)}
              >
                {profileLabels[profile] ?? profile}
              </button>
            ))}
          </div>

          <div className="port-rule-list">
            {PORT_ORDER.map((def) => {
              const open = Boolean(row[String(def.port)]);
              return (
                <div className="port-rule-row" key={def.port}>
                  <span className="pr-left">
                    <strong>{def.port}</strong>
                    <small>{portLabels[String(def.port)] ?? def.name}</small>
                  </span>
                  <span className={`pill ${open ? 'pill-green' : 'pill-red'}`}>{open ? 'OPEN' : 'CLOSED'}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {hasOverrides && (
        <section className="override-stack" aria-label="Firewall overrides">
          <div className="override-section-title">
            <Zap size={15} aria-hidden="true" /> OVERRIDES · APPLY AFTER BASE
          </div>
          {overrides.map((override, index) => (
            <div className="override-card" key={override.id}>
              <div className="override-condition">
                <ShieldAlert size={14} aria-hidden="true" /> OVERRIDE {index + 1} · {override.condition}
              </div>
              <div className="override-effect">{override.effect}</div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 3: Rollback steps 1, 2 and 3
// ---------------------------------------------------------------------------

function StepHead({ number, title, kicker }: { number: number; title: string; kicker: string }) {
  return (
    <div className="step-head">
      <span className="step-num">{number}</span>
      <div>
        <div className="step-kicker">{kicker}</div>
        <div className="step-title">{title}</div>
      </div>
    </div>
  );
}

function RollbackManual({ state }: { state: RoleState }) {
  const panel = state.panel;
  const hasStep1 = Boolean(panel.tier_sequences);
  const tierSequences = (panel.tier_sequences ?? {}) as Record<string, string[]>;
  const hasStep2 = Array.isArray(panel.shard_rules);
  const shardRules = (hasStep2 ? panel.shard_rules : []) as ShardRuleView[];
  const walOverride = typeof panel.wal_override === 'string' ? (panel.wal_override as string) : null;

  return (
    <div className="section-stack">
      {hasStep1 && !hasStep2 && (
        <ManualHelper>
          Part A holds Step 1 only. Read the tier sequence aloud, then ask Manual Part B for Steps 2 and 3.
        </ManualHelper>
      )}
      {!hasStep1 && (
        <ManualHelper>
          Part B holds Steps 2 and 3 only. Get the cluster tier’s sequence from Manual Part A first.
        </ManualHelper>
      )}

      {hasStep1 && (
        <section className="manual-card" aria-label="Step 1 cluster tier sequences">
          <StepHead number={1} title="Find the tier sequence" kicker="STEP 1 OF 3 · CLUSTER TIER" />
          <div className="tier-table">
            {CLUSTER_TIERS.map((tier) => {
              const sequence = tierSequences[tier] ?? [];
              return (
                <div className="tier-row" key={tier}>
                  <span className="tier-name">{tier}</span>
                  <span className="tier-seq">
                    {sequence.map((token, index) => (
                      <Fragment key={`${tier}-${index}`}>
                        <span className="seq-chip">{token}</span>
                        {index < sequence.length - 1 && (
                          <ChevronRight size={14} aria-hidden="true" className="seq-arrow" />
                        )}
                      </Fragment>
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {hasStep2 && (
        <section className="manual-card" aria-label="Step 2 shard order rules">
          <StepHead number={2} title="Apply the shard order rule" kicker="STEP 2 OF 3 · SHARD PREFIX" />
          <div className="shard-list">
            {shardRules.map((rule) => (
              <div className="shard-row" key={rule.shard}>
                <span className="shard-name">{rule.shard}</span>
                <span className="shard-text">{rule.text}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {walOverride && (
        <section className="override-stack" aria-label="Step 3 WAL override">
          <div className="step-head override-step-head">
            <span className="step-num amber">3</span>
            <div>
              <div className="step-kicker">STEP 3 OF 3 · AFTER STEP 2</div>
              <div className="step-title">WAL checksum override</div>
            </div>
          </div>
          <div className="override-card big">
            <div className="override-condition">
              <Zap size={14} aria-hidden="true" /> ONLY IF WAL CHECKSUM IS CORRUPT
            </div>
            <div className="override-effect">{walOverride}</div>
          </div>
        </section>
      )}
    </div>
  );
}
