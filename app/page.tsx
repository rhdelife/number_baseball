"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ——— 타입 ———

type EvaluateResult = { strikes: number; balls: number };

type TeamState = {
  name: string;
  secret: string;
  attempts: number;
  lastGuess: string | null;
  lastResult: string | null;
  cleared: boolean;
  /** 정답(홈런) 시각(ms). 등수는 이 값이 빠른 순 */
  clearedAt: number | null;
};

type LogEntry = {
  id: string;
  at: number;
  teamIndex: number;
  teamName: string;
  guess: string;
  resultLabel: string;
  isCorrect: boolean;
};

/** localStorage에 저장되는 필드만 (teamCount, teams, log) */
type PersistedPayload = {
  teamCount: number;
  teams: TeamState[];
  log: LogEntry[];
};

const MAX_TEAMS = 10;
const LOG_CAP = 300;
const STORAGE_KEY = "baseball-mc-4digit-v1";

// ——— 숫자야구 판정 ———

function evaluateGuess(secret: string, guess: string): EvaluateResult {
  const s = secret.split("");
  const g = guess.split("");
  const usedS = [false, false, false, false];
  const usedG = [false, false, false, false];
  let strikes = 0;

  for (let i = 0; i < 4; i++) {
    if (g[i] === s[i]) {
      strikes++;
      usedS[i] = true;
      usedG[i] = true;
    }
  }

  let balls = 0;
  for (let i = 0; i < 4; i++) {
    if (usedG[i]) continue;
    for (let j = 0; j < 4; j++) {
      if (usedS[j]) continue;
      if (g[i] === s[j]) {
        balls++;
        usedS[j] = true;
        break;
      }
    }
  }

  return { strikes, balls };
}

// ——— 공통 4자리 규칙 (정답·추측 동일) ———

function validateFourDigitUnique(value: string): { ok: true } | { ok: false; message: string } {
  const trimmed = value.trim();
  if (trimmed.length !== 4) {
    return { ok: false, message: "정확히 4자리를 입력하세요." };
  }
  if (!/^\d{4}$/.test(trimmed)) {
    return { ok: false, message: "0~9 숫자만 사용할 수 있습니다." };
  }
  if (new Set(trimmed.split("")).size !== 4) {
    return { ok: false, message: "숫자는 중복 없이 입력하세요." };
  }
  return { ok: true };
}

/** 정답(시크릿) 검증 — 추측과 규칙은 같으나 호출부를 분리 */
function validateSecretAnswer(value: string): { ok: true } | { ok: false; message: string } {
  return validateFourDigitUnique(value);
}

/** 추측 입력 검증 */
function validateGuessInput(value: string): { ok: true } | { ok: false; message: string } {
  return validateFourDigitUnique(value);
}

// ——— 랜덤 ———

function generateRandomSecret(): string {
  const pool = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 4).join("");
}

function collectValidActiveSecrets(
  teams: TeamState[],
  teamCount: number,
  excludeIndex: number,
): Set<string> {
  const used = new Set<string>();
  for (let j = 0; j < teamCount; j++) {
    if (j === excludeIndex) continue;
    const s = teams[j].secret;
    if (validateSecretAnswer(s).ok) used.add(s);
  }
  return used;
}

function generateRandomSecretUnique(
  teams: TeamState[],
  teamCount: number,
  excludeIndex: number,
): string {
  const used = collectValidActiveSecrets(teams, teamCount, excludeIndex);
  let s = generateRandomSecret();
  let guard = 0;
  while (used.has(s) && guard < 500) {
    s = generateRandomSecret();
    guard++;
  }
  return s;
}

function generateAllUniqueSecrets(teamCount: number): string[] {
  const used = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < teamCount; i++) {
    let s = generateRandomSecret();
    let guard = 0;
    while (used.has(s) && guard < 500) {
      s = generateRandomSecret();
      guard++;
    }
    used.add(s);
    out.push(s);
  }
  return out;
}

/** 활성 팀 중 동일 정답이 있으면 그 팀 인덱스, 없으면 -1 */
function findDuplicateSecretIndex(
  teams: TeamState[],
  teamCount: number,
  secret: string,
  excludeIndex: number,
): number {
  if (!validateSecretAnswer(secret).ok) return -1;
  for (let j = 0; j < teamCount; j++) {
    if (j === excludeIndex) continue;
    if (teams[j].secret === secret) return j;
  }
  return -1;
}

// ——— 포맷 · 팀 슬롯 ———

function formatResult(r: EvaluateResult): string {
  if (r.strikes === 4) return "정답";
  if (r.strikes === 0 && r.balls === 0) return "OUT";
  return `${r.strikes}S ${r.balls}B`;
}

function makeTeams(count: number): TeamState[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `${i + 1}팀`,
    secret: "",
    attempts: 0,
    lastGuess: null,
    lastResult: null,
    cleared: false,
    clearedAt: null,
  }));
}

function newLogId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function defaultTeamName(index: number): string {
  return `${index + 1}팀`;
}

function resolveTeamDisplayName(team: TeamState, index: number): string {
  const s = team.name.trim();
  return s.length > 0 ? s : defaultTeamName(index);
}

function normalizeTeamsFromSave(arr: unknown): TeamState[] {
  const base = makeTeams(MAX_TEAMS);
  if (!Array.isArray(arr)) return base;
  for (let i = 0; i < Math.min(arr.length, MAX_TEAMS); i++) {
    const t = arr[i] as Partial<TeamState>;
    if (t && typeof t === "object") {
      const savedName = typeof t.name === "string" ? t.name.trim() : "";
      const cleared = Boolean(t.cleared);
      const savedClearedAt =
        typeof t.clearedAt === "number" && t.clearedAt > 0 ? t.clearedAt : null;
      base[i] = {
        name: savedName || defaultTeamName(i),
        secret: typeof t.secret === "string" ? t.secret : "",
        attempts: typeof t.attempts === "number" ? t.attempts : 0,
        lastGuess: t.lastGuess ?? null,
        lastResult: t.lastResult ?? null,
        cleared,
        clearedAt: cleared ? savedClearedAt : null,
      };
    }
  }
  return base;
}

/** 클리어했는데 clearedAt 없는 예전 데이터: 로그에서 최초 정답 시각 추정 */
function backfillClearedAtFromLog(teams: TeamState[], log: LogEntry[]): TeamState[] {
  return teams.map((t, i) => {
    if (!t.cleared) return { ...t, clearedAt: null };
    if (typeof t.clearedAt === "number" && t.clearedAt > 0) return t;
    let earliest = Infinity;
    for (const e of log) {
      if (e.teamIndex === i && e.isCorrect && e.at < earliest) earliest = e.at;
    }
    return { ...t, clearedAt: earliest === Infinity ? null : earliest };
  });
}

function loadPersisted(): PersistedPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (typeof data.teamCount !== "number" || !Array.isArray(data.log)) return null;
    const n = Math.min(MAX_TEAMS, Math.max(1, Math.floor(data.teamCount)));
    const log = (data.log as LogEntry[]).slice(0, LOG_CAP);
    const teams = backfillClearedAtFromLog(normalizeTeamsFromSave(data.teams), log);
    return { teamCount: n, teams, log };
  } catch {
    return null;
  }
}

function savePersisted(payload: PersistedPayload) {
  if (typeof window === "undefined") return;
  try {
    const slim: PersistedPayload = {
      teamCount: payload.teamCount,
      teams: payload.teams,
      log: payload.log.slice(0, LOG_CAP),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
  } catch {
    /* ignore quota */
  }
}

export default function Page() {
  const [hydrated, setHydrated] = useState(false);
  const [teamCount, setTeamCount] = useState(10);
  const [teams, setTeams] = useState<TeamState[]>(() => makeTeams(MAX_TEAMS));
  const [log, setLog] = useState<LogEntry[]>([]);
  const [selectedTeamIndex, setSelectedTeamIndex] = useState(0);
  const [guessInput, setGuessInput] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [homerModalTeam, setHomerModalTeam] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState(false);
  /** 전체 로그 패널: 전체 | 팀 인덱스 */
  const [logTeamFilter, setLogTeamFilter] = useState<"all" | number>("all");
  const guessInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = loadPersisted();
    if (saved) {
      setTeamCount(saved.teamCount);
      setTeams(saved.teams);
      setLog(saved.log);
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    savePersisted({ teamCount, teams, log });
  }, [hydrated, teamCount, teams, log]);

  useEffect(() => {
    if (homerModalTeam === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHomerModalTeam(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [homerModalTeam]);

  const activeTeams = useMemo(() => teams.slice(0, teamCount), [teams, teamCount]);

  useEffect(() => {
    if (logTeamFilter !== "all" && logTeamFilter >= teamCount) {
      setLogTeamFilter("all");
    }
  }, [teamCount, logTeamFilter]);

  const filteredLog = useMemo(() => {
    if (logTeamFilter === "all") return log;
    return log.filter((e) => e.teamIndex === logTeamFilter);
  }, [log, logTeamFilter]);

  /** 맞춘 시각(clearedAt) 빠른 순. 동시 정답이면 공동 순위(다음 순위 건너뜀) */
  const leaderboard = useMemo(() => {
    type Row = {
      rank: number;
      index: number;
      name: string;
      clearedAt: number;
      attempts: number;
    };
    const cleared: Row[] = [];
    activeTeams.forEach((t, i) => {
      if (!t.cleared || t.clearedAt == null) return;
      cleared.push({
        rank: 0,
        index: i,
        name: resolveTeamDisplayName(t, i),
        clearedAt: t.clearedAt,
        attempts: t.attempts,
      });
    });
    cleared.sort((a, b) => a.clearedAt - b.clearedAt || a.index - b.index);
    let compRank = 1;
    for (let pos = 0; pos < cleared.length; ) {
      const t0 = cleared[pos].clearedAt;
      let end = pos;
      while (end < cleared.length && cleared[end].clearedAt === t0) {
        cleared[end].rank = compRank;
        end++;
      }
      compRank += end - pos;
      pos = end;
    }
    const uncleared = activeTeams
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => !t.cleared)
      .map(({ t, i }) => ({
        index: i,
        name: resolveTeamDisplayName(t, i),
        attempts: t.attempts,
      }));
    return { cleared: cleared, uncleared };
  }, [activeTeams]);

  const applyTeamCount = useCallback((n: number) => {
    const next = Math.min(MAX_TEAMS, Math.max(1, n));
    setTeamCount(next);
    setSelectedTeamIndex((i) => Math.min(i, next - 1));
  }, []);

  const fullReset = useCallback(() => {
    const fresh = makeTeams(MAX_TEAMS);
    setTeamCount(10);
    setTeams(fresh);
    setLog([]);
    setSelectedTeamIndex(0);
    setGuessInput("");
    setFeedback(null);
    setHomerModalTeam(null);
    savePersisted({ teamCount: 10, teams: fresh, log: [] });
  }, []);

  const focusGuessInput = () => {
    requestAnimationFrame(() => guessInputRef.current?.focus());
  };

  const setSecretAt = (index: number, secret: string) => {
    setTeams((prev) =>
      prev.map((t, i) => (i === index ? { ...t, secret } : t)),
    );
  };

  const setTeamNameAt = (index: number, name: string) => {
    const next = name.slice(0, 24);
    setTeams((prev) =>
      prev.map((t, i) => (i === index ? { ...t, name: next } : t)),
    );
  };

  const ensureTeamNameOnBlur = (index: number) => {
    setTeams((prev) =>
      prev.map((t, i) =>
        i === index && !t.name.trim() ? { ...t, name: defaultTeamName(index) } : t,
      ),
    );
  };

  const randomOne = (index: number) => {
    setTeams((prev) => {
      const nextSecret = generateRandomSecretUnique(prev, teamCount, index);
      return prev.map((t, i) => (i === index ? { ...t, secret: nextSecret } : t));
    });
  };

  const randomAll = () => {
    const secrets = generateAllUniqueSecrets(teamCount);
    setTeams((prev) =>
      prev.map((t, i) => (i < teamCount ? { ...t, secret: secrets[i] } : t)),
    );
  };

  const selectedTeam = teams[selectedTeamIndex];
  const selectedCleared = selectedTeam?.cleared ?? false;

  const onSubmitGuess = () => {
    setFeedback(null);
    const team = teams[selectedTeamIndex];
    if (!team) {
      setFeedback("팀을 선택하세요.");
      focusGuessInput();
      return;
    }
    if (team.cleared) {
      setFeedback("클리어한 팀입니다. 입력할 수 없습니다.");
      focusGuessInput();
      return;
    }
    const secretCheck = validateSecretAnswer(team.secret);
    if (!secretCheck.ok || team.secret.length !== 4) {
      setFeedback("먼저 해당 팀의 정답 4자리를 올바르게 설정하세요.");
      focusGuessInput();
      return;
    }
    if (findDuplicateSecretIndex(teams, teamCount, team.secret, selectedTeamIndex) !== -1) {
      setFeedback("다른 팀과 정답이 겹칩니다. 정답을 수정한 뒤 다시 시도하세요.");
      focusGuessInput();
      return;
    }
    const g = validateGuessInput(guessInput);
    if (!g.ok) {
      setFeedback(g.message);
      focusGuessInput();
      return;
    }
    const guess = guessInput.trim();
    const { strikes, balls } = evaluateGuess(team.secret, guess);
    const label = formatResult({ strikes, balls });
    const isCorrect = strikes === 4;
    const now = Date.now();

    setTeams((prev) =>
      prev.map((t, i) => {
        if (i !== selectedTeamIndex) return t;
        return {
          ...t,
          attempts: t.attempts + 1,
          lastGuess: guess,
          lastResult: label,
          cleared: isCorrect ? true : t.cleared,
          clearedAt: isCorrect ? now : t.clearedAt,
        };
      }),
    );

    const displayName = resolveTeamDisplayName(team, selectedTeamIndex);

    setLog((prev) =>
      [
        {
          id: newLogId(),
          at: now,
          teamIndex: selectedTeamIndex,
          teamName: displayName,
          guess,
          resultLabel: label,
          isCorrect,
        },
        ...prev,
      ].slice(0, LOG_CAP),
    );

    if (isCorrect) {
      setHomerModalTeam(displayName);
    }
    setFeedback(isCorrect ? "홈런! 정답입니다!" : `결과: ${label}`);
    setGuessInput("");
    focusGuessInput();
  };

  const timeStr = (at: number) =>
    new Date(at).toLocaleString("ko-KR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

  const clearTimeStr = (at: number) =>
    new Date(at).toLocaleString("ko-KR", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

  const maskSecret = (secret: string, valid: boolean) => {
    if (!valid) return "—";
    return showSecrets ? secret : "••••";
  };

  if (!hydrated) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 text-sky-300">
        <span className="text-4xl animate-bounce">⚾</span>
        <p className="text-lg text-slate-300">잠깐만 기다려 주세요…</p>
      </main>
    );
  }

  const card =
    "rounded-[1.75rem] border border-blue-500/35 bg-slate-800/85 p-5 shadow-[0_12px_40px_-12px_rgba(30,58,138,0.55)] backdrop-blur-md";

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 pb-14">
      <header className="mb-8 rounded-[2rem] border border-blue-400/30 bg-slate-800/90 px-6 py-6 shadow-lg shadow-blue-950/40 backdrop-blur-sm">
        <h1 className="text-2xl text-sky-300 md:text-3xl">
          <span className="mr-2 inline-block animate-pulse">⚾</span>
          4자리 숫자야구 · 사회자 보드
        </h1>
        <p className="mt-2 text-base text-slate-400">
          팀이 외친 숫자를 넣으면 바로 판정돼요. 새로고침해도 그대로 유지돼요 ✨
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className={`space-y-4 ${card}`}>
          <h2 className="flex items-center gap-2 text-lg text-sky-400">
            <span>🎮</span> 1. 게임 설정
          </h2>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1.5 text-sm text-slate-400">
              <span>팀 수 (1~10)</span>
              <input
                type="number"
                min={1}
                max={MAX_TEAMS}
                value={teamCount}
                onChange={(e) => applyTeamCount(Number(e.target.value))}
                className="w-28 rounded-2xl border border-blue-500/50 bg-slate-900/80 px-3 py-2.5 text-center font-mono text-lg text-sky-100 shadow-inner focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </label>
            <button
              type="button"
              onClick={fullReset}
              className="rounded-full border border-rose-500/50 bg-rose-950/60 px-5 py-2.5 text-sm text-rose-200 shadow-sm transition hover:scale-[1.02] hover:bg-rose-900/50 active:scale-[0.98]"
            >
              🔄 전체 초기화
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-blue-500/25 pt-5">
            <h2 className="flex items-center gap-2 text-lg text-indigo-300">
              <span>🔐</span>
              <span className="leading-snug">
                2. 팀별 정답
                <span className="mt-0.5 block text-xs font-normal text-slate-500">
                  팀명 설정 · 4자리 · 팀 간 정답 중복 불가 · 0 가능
                </span>
              </span>
            </h2>
            <label className="flex cursor-pointer select-none items-center gap-2 rounded-full border border-blue-400/40 bg-blue-950/50 px-3 py-1.5 text-sm text-sky-200 transition hover:bg-blue-900/40">
              <input
                type="checkbox"
                checked={showSecrets}
                onChange={(e) => setShowSecrets(e.target.checked)}
                className="h-4 w-4 rounded-md border-blue-500 bg-slate-900 text-sky-500 focus:ring-sky-400"
              />
              정답 보기
            </label>
          </div>
          <div className="mb-1 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={randomAll}
              className="rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 px-4 py-2 text-sm text-white shadow-md shadow-blue-900/40 transition hover:brightness-110 active:scale-[0.98]"
            >
              🎲 전체 랜덤 (중복 없음)
            </button>
          </div>
          <div className="max-h-[280px] space-y-2 overflow-y-auto pr-1">
            {activeTeams.map((t, i) => {
              const formatCheck =
                t.secret.length > 0 ? validateSecretAnswer(t.secret) : ({ ok: true as const });
              const formatInvalid = t.secret.length > 0 && !formatCheck.ok;
              const dupJ = findDuplicateSecretIndex(teams, teamCount, t.secret, i);
              const dupInvalid = dupJ >= 0;
              return (
                <div
                  key={i}
                  className={`flex flex-wrap items-end gap-2 rounded-2xl border px-3 py-2.5 transition ${
                    dupInvalid
                      ? "border-rose-500/60 bg-rose-950/40 shadow-sm shadow-rose-900/30"
                      : "border-blue-500/20 bg-slate-900/50 hover:border-blue-400/40"
                  }`}
                >
                  <label className="flex min-w-[7rem] max-w-[11rem] flex-1 flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500">팀명</span>
                    <input
                      type="text"
                      maxLength={24}
                      value={t.name}
                      placeholder={defaultTeamName(i)}
                      onChange={(e) => setTeamNameAt(i, e.target.value)}
                      onBlur={() => ensureTeamNameOnBlur(i)}
                      className="w-full rounded-lg border border-blue-500/35 bg-slate-950 px-2 py-1.5 text-sm text-sky-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none focus:ring-1 focus:ring-sky-500/25"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500">정답</span>
                    <input
                      type={showSecrets ? "text" : "password"}
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete="off"
                      value={t.secret}
                      onChange={(e) => setSecretAt(i, e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="0000"
                      className="w-24 rounded-xl border border-blue-500/40 bg-slate-950 px-2 py-1.5 font-mono text-lg tracking-widest text-sky-100 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => randomOne(i)}
                    className="mb-0.5 rounded-full bg-sky-600/30 px-3 py-1.5 text-xs text-sky-200 transition hover:bg-sky-500/40"
                  >
                    ✨ 랜덤
                  </button>
                  {formatInvalid && (
                    <span className="text-xs text-amber-300">
                      {formatCheck.ok ? "" : formatCheck.message}
                    </span>
                  )}
                  {dupInvalid && (
                    <span className="text-xs text-rose-300">
                      {teams[dupJ].name}과(와) 같아요
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className={`space-y-4 ${card}`}>
          <h2 className="flex items-center gap-2 text-lg text-cyan-300">
            <span>🎯</span> 3. 추측 입력
          </h2>
          <label className="flex flex-col gap-1.5 text-sm text-slate-400">
            <span>입력할 팀</span>
            <select
              value={selectedTeamIndex}
              onChange={(e) => setSelectedTeamIndex(Number(e.target.value))}
              className={`max-w-xs rounded-2xl border px-4 py-2.5 text-slate-100 shadow-inner focus:outline-none focus:ring-2 ${
                selectedCleared
                  ? "border-amber-500/50 bg-amber-950/50 ring-2 ring-amber-600/30"
                  : "border-blue-500/40 bg-slate-900/90 focus:border-sky-400 focus:ring-sky-500/25"
              }`}
            >
              {activeTeams.map((t, i) => (
                <option key={i} value={i} className="bg-slate-900 text-slate-100">
                  {resolveTeamDisplayName(t, i)}
                  {t.cleared ? " · 클리어" : ""}
                </option>
              ))}
            </select>
          </label>
          {selectedCleared && (
            <p className="rounded-2xl border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-sm text-amber-200">
              🌟 클리어한 팀이에요 — 추측 입력은 쉬어가요
            </p>
          )}
          <label className="flex flex-col gap-1.5 text-sm text-slate-400">
            <span>추측 숫자 (4자리)</span>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={guessInputRef}
                type="text"
                inputMode="numeric"
                maxLength={4}
                disabled={selectedCleared}
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !selectedCleared) onSubmitGuess();
                }}
                placeholder="0000"
                className="w-44 rounded-2xl border border-sky-500/45 bg-slate-950 px-4 py-3 font-mono text-2xl tracking-[0.2em] text-sky-100 shadow-inner focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/25 disabled:cursor-not-allowed disabled:opacity-45"
              />
              <button
                type="button"
                disabled={selectedCleared}
                onClick={onSubmitGuess}
                className="rounded-full bg-gradient-to-r from-cyan-500 to-blue-600 px-8 py-3 text-base text-white shadow-lg shadow-blue-950/50 transition hover:brightness-110 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              >
                제출 💫
              </button>
            </div>
          </label>
          {feedback && (
            <p
              className={`rounded-2xl border px-4 py-3 text-base ${
                feedback.includes("홈런") || feedback.includes("정답")
                  ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-200"
                  : "border-amber-500/40 bg-amber-950/35 text-amber-100"
              }`}
            >
              {feedback}
            </p>
          )}
        </section>
      </div>

      <section className={`${card} mt-6`}>
        <h2 className="mb-3 flex flex-wrap items-center gap-2 text-lg text-amber-300">
          <span>🏅</span> 등수
          <span className="text-sm font-normal text-slate-500">
            맞춘 시간이 빠른 팀이 위 · 동시 홈런은 공동 순위
          </span>
        </h2>
        {leaderboard.cleared.length === 0 && leaderboard.uncleared.length === 0 ? (
          <p className="text-sm text-slate-500">활성 팀이 없습니다.</p>
        ) : leaderboard.cleared.length === 0 ? (
          <p className="text-sm text-slate-500">아직 클리어한 팀이 없어요.</p>
        ) : (
          <ol className="mb-4 space-y-2">
            {leaderboard.cleared.map((row) => (
              <li
                key={row.index}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-amber-950/20 px-4 py-2.5 text-sm"
              >
                <span className="min-w-[2.5rem] font-bold text-amber-300">{row.rank}위</span>
                <span className="font-medium text-sky-200">{row.name}</span>
                <span className="text-slate-400">{clearTimeStr(row.clearedAt)}</span>
                <span className="text-xs text-slate-500">({row.attempts}시도)</span>
              </li>
            ))}
          </ol>
        )}
        {leaderboard.uncleared.length > 0 && (
          <div className="border-t border-blue-500/20 pt-3">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
              진행 중 (순위 제외)
            </p>
            <ul className="flex flex-wrap gap-2">
              {leaderboard.uncleared.map((u) => (
                <li
                  key={u.index}
                  className="rounded-full border border-slate-600/60 bg-slate-900/60 px-3 py-1 text-xs text-slate-400"
                >
                  {u.name}
                  {u.attempts > 0 ? ` · ${u.attempts}시도` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className={card}>
          <h2 className="mb-4 flex items-center gap-2 text-lg text-sky-300">
            <span>📊</span> 4. 팀 현황판 <span className="text-sm font-normal text-slate-500">(번호순)</span>
          </h2>
          <div className="overflow-x-auto rounded-2xl border border-blue-500/30 bg-slate-900/60">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="bg-gradient-to-r from-blue-900/90 via-indigo-900/85 to-slate-900/90 text-sky-200">
                  <th className="rounded-tl-xl py-3 pl-3 pr-2">팀</th>
                  <th className="py-3 pr-2">정답</th>
                  <th className="py-3 pr-2">시도</th>
                  <th className="py-3 pr-2">최근 입력</th>
                  <th className="py-3 pr-2">최근 결과</th>
                  <th className="rounded-tr-xl py-3 pr-3">상태</th>
                </tr>
              </thead>
              <tbody>
                {activeTeams.map((t, i) => {
                  const validSecret = validateSecretAnswer(t.secret).ok;
                  return (
                    <tr
                      key={i}
                      className={`border-t border-blue-500/15 ${
                        t.cleared
                          ? "bg-gradient-to-r from-emerald-950/55 to-teal-950/45"
                          : "hover:bg-blue-950/35"
                      }`}
                    >
                      <td className="py-2.5 pl-3 pr-2 font-medium text-sky-200">
                        {resolveTeamDisplayName(t, i)}
                      </td>
                      <td className="py-2.5 pr-2 font-mono tracking-widest text-slate-200">
                        {maskSecret(t.secret, validSecret)}
                      </td>
                      <td className="py-2.5 pr-2 text-slate-400">{t.attempts}</td>
                      <td className="py-2.5 pr-2 font-mono text-slate-200">{t.lastGuess ?? "—"}</td>
                      <td className="py-2.5 pr-2 text-slate-400">{t.lastResult ?? "—"}</td>
                      <td className="py-2.5 pr-3">
                        {t.cleared ? (
                          <span className="inline-flex items-center rounded-full bg-gradient-to-r from-emerald-500 to-cyan-600 px-3 py-1 text-xs font-medium text-white shadow-sm shadow-emerald-900/40">
                            🏆 클리어
                          </span>
                        ) : (
                          <span className="text-slate-500">진행 중</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className={card}>
          <h2 className="mb-3 flex flex-wrap items-center gap-2 text-lg text-indigo-300">
            <span>📝</span> 5. 전체 로그
            <span className="text-sm font-normal text-slate-500">
              최신 위 · 최대 {LOG_CAP}건
            </span>
          </h2>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <label className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
              <span className="shrink-0">팀 필터</span>
              <select
                value={logTeamFilter === "all" ? "all" : String(logTeamFilter)}
                onChange={(e) => {
                  const v = e.target.value;
                  setLogTeamFilter(v === "all" ? "all" : Number(v));
                }}
                className="min-w-[10rem] rounded-xl border border-blue-500/40 bg-slate-900/90 px-3 py-2 text-slate-100 shadow-inner focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/25"
              >
                <option value="all" className="bg-slate-900">
                  전체 팀
                </option>
                {activeTeams.map((t, i) => (
                  <option key={i} value={i} className="bg-slate-900">
                    {resolveTeamDisplayName(t, i)}
                  </option>
                ))}
              </select>
            </label>
            {log.length > 0 && (
              <span className="text-xs text-slate-500">
                {logTeamFilter === "all"
                  ? `총 ${log.length}건 표시`
                  : `표시 ${filteredLog.length}건 / 전체 ${log.length}건`}
              </span>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto rounded-2xl border border-blue-500/25 bg-slate-900/55">
            {log.length === 0 ? (
              <p className="p-5 text-center text-slate-500">아직 기록이 없어요 🌱</p>
            ) : filteredLog.length === 0 ? (
              <p className="p-5 text-center text-slate-500">
                선택한 팀에 해당하는 기록이 없어요.
              </p>
            ) : (
              <ul className="divide-y divide-blue-500/15">
                {filteredLog.map((entry) => (
                  <li
                    key={entry.id}
                    className={`flex flex-wrap gap-x-3 gap-y-1 px-4 py-2.5 text-sm ${
                      entry.isCorrect ? "bg-emerald-950/30" : ""
                    }`}
                  >
                    <span className="font-mono text-slate-500">{timeStr(entry.at)}</span>
                    <span className="font-medium text-sky-300">{entry.teamName}</span>
                    <span className="font-mono text-slate-100">{entry.guess}</span>
                    <span className="text-slate-400">{entry.resultLabel}</span>
                    <span
                      className={
                        entry.isCorrect ? "font-medium text-emerald-400" : "text-slate-500"
                      }
                    >
                      {entry.isCorrect ? "✓ 정답" : "오답"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {homerModalTeam !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-md"
          role="presentation"
          onClick={() => setHomerModalTeam(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="homer-title"
            className="max-w-md rounded-[2rem] border-2 border-sky-400/60 bg-gradient-to-b from-slate-800 via-blue-950 to-slate-900 p-8 text-center shadow-[0_24px_64px_-12px_rgba(56,189,248,0.35)]"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium tracking-widest text-sky-400">✨ HOME RUN ✨</p>
            <h2
              id="homer-title"
              className="mt-2 text-5xl text-transparent bg-clip-text bg-gradient-to-r from-sky-300 via-cyan-300 to-indigo-400 sm:text-6xl"
            >
              홈런!
            </h2>
            <p className="mt-5 text-lg text-slate-200">
              <span className="font-medium text-sky-300">{homerModalTeam}</span>
              <br />
              <span className="text-base text-slate-400">4자리를 싹 다 맞췄어요 🎉</span>
            </p>
            <button
              type="button"
              onClick={() => setHomerModalTeam(null)}
              className="mt-8 w-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-600 py-3.5 text-lg text-white shadow-lg shadow-blue-950/50 transition hover:brightness-110 active:scale-[0.98]"
            >
              확인 · 야호!
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
