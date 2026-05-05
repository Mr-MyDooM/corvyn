export type TaskCategory =
  | 'simple'
  | 'test'
  | 'medium'
  | 'complex'
  | 'debug'
  | 'security'
  | 'generate';

const WEIGHTS: Record<TaskCategory, Record<string, number>> = {
  security: {
    security: 3, auth: 3, authentication: 3, authorization: 3, jwt: 3, oauth: 3,
    token: 2, credential: 2, password: 2.5, encrypt: 2.5, decrypt: 2, vulnerability: 3,
    xss: 3, csrf: 3, injection: 3, cors: 2, secret: 2, sanitize: 2, permission: 2,
    'access control': 3, ssl: 2.5, tls: 2, hash: 1.5, bcrypt: 2, session: 1.5,
    secure: 2.5, insecure: 2.5, validation: 1.5, 'api key': 2.5,
    'plain text': 2, certificate: 2, 'brute force': 3, whitelisting: 2.5,
    httponly: 2.5, cookie: 1.5, saml: 3, 'sign on': 2, sso: 3,
    signature: 2, audit: 2, 'ip whitelist': 3,
  },
  debug: {
    fix: 3, bug: 3, error: 2.5, debug: 3, broken: 2.5, crash: 2.5, wrong: 2,
    fail: 2.5, exception: 2.5, trace: 2, undefined: 2, 'null': 1.5, issue: 1.5,
    'not working': 3, 'not loading': 3, 'not rendering': 3, 'not responding': 3,
    'not showing': 3, 'not displaying': 3, 'not being applied': 3,
    'wont load': 3, "won't load": 3, 'wont stop': 3, "won't stop": 3,
    'fails to load': 3, 'returning wrong': 3, 'returns wrong': 3,
    'wrong data': 3, 'wrong result': 3, 'wrong output': 3,
    'incorrect data': 3, 'unexpected result': 3,
    'returns empty': 3, 'returns 404': 3, 'returns 500': 3,
    'keeps dropping': 3, 'stopped running': 3, 'keeps restarting': 3,
    'stack trace': 2.5, hang: 2.5, freeze: 2.5, leak: 2, timeout: 2,
    failing: 2.5, slow: 1.5, 'race condition': 3, '500': 2, '404': 1.5,
    dropping: 2, loop: 1.5, truncated: 2, 'off by one': 3,
    stale: 2, stutters: 2, stutter: 2, 'infinite loop': 3,
    restarting: 2, duplicate: 2,
  },
  test: {
    test: 3, spec: 2.5, jest: 3, vitest: 3, mocha: 3, chai: 2, assert: 2,
    coverage: 2, 'unit test': 3, 'integration test': 3, e2e: 2.5, mock: 2,
    fixture: 2, snapshot: 2, expect: 1.5,
  },
  complex: {
    architect: 3, architecture: 3, design: 2, system: 1.5, structure: 2,
    framework: 2, boilerplate: 2, migration: 2.5, rewrite: 2.5,
    microservice: 3, monorepo: 2, infrastructure: 2.5, scale: 1.5, pattern: 1.5,
    plugin: 2, turborepo: 2, 'zero downtime': 3, terraform: 2.5,
    kubernetes: 2.5, 'ci cd': 2.5, pipeline: 2, sharding: 3,
    'multi tenant': 3, 'event sourcing': 3, failover: 3,
  },
  generate: {
    generate: 3, create: 2.5, write: 2, build: 2, make: 1.5, produce: 2,
    compose: 2, draft: 2, setup: 2, init: 2, 'new': 1.5,
    implement: 2, add: 1, develop: 1.5, documentation: 2, scaffold: 2.5,
    dockerfile: 2, workflow: 2, middleware: 1.5, endpoint: 1.5,
  },
  medium: {
    refactor: 3, improve: 2.5, optimize: 2.5, update: 2, modify: 2, change: 1.5,
    'add feature': 2.5, enhance: 2, clean: 1.5, rename: 1.5, move: 1, restructure: 2,
    upgrade: 2, convert: 2, adjust: 1.5,
  },
  simple: {
    explain: 3, describe: 2.5, 'what is': 3, 'how does': 2.5, define: 2.5,
    'tell me': 2, 'show me': 2, list: 1.5, summarize: 2, help: 1,
    understand: 2, meaning: 2, difference: 2, compare: 2, 'what': 1.5,
  },
};

const PRIORITY: TaskCategory[] = [
  'security', 'debug', 'test', 'complex', 'generate', 'medium', 'simple',
];

function stem(word: string): string {
  if (word.length <= 3) return word;
  return word
    .replace(/(ing|tion|ment|ness|able|ible|ity|ies|ed|er|ly|s)$/i, '')
    .replace(/(at|iz|is)$/i, '');
}

function scoreTfIdf(input: string): TaskCategory {
  const text = input.toLowerCase();
  const words = text.split(/[\s,;:.!?()\[\]{}"']+/).filter((w) => w.length > 1);
  const stemmedWords = words.map(stem);
  const scores: Record<string, number> = {};

  for (const cat of PRIORITY) {
    let score = 0;
    const dict = WEIGHTS[cat];
    for (const [term, weight] of Object.entries(dict)) {
      if (term.includes(' ') && text.includes(term)) { score += weight * 1.5; continue; }
      if (words.includes(term)) { score += weight; continue; }
      const termStem = stem(term);
      if (stemmedWords.some((sw) => sw === termStem || sw.startsWith(termStem) || termStem.startsWith(sw))) {
        score += weight * 0.7;
      }
    }
    scores[cat] = score;
  }

  let best: TaskCategory = 'medium';
  let bestScore = 0;
  for (const cat of PRIORITY) {
    if (scores[cat]! > bestScore) { bestScore = scores[cat]!; best = cat; }
  }
  return bestScore >= 1.5 ? best : 'medium';
}

interface TiebreakerRule {
  requiredWords: string[];
  blockedWords?: string[];
  result: TaskCategory;
}

const TIEBREAKER_RULES: TiebreakerRule[] = [
  { requiredWords: ['write', 'seed'], result: 'generate' },
  { requiredWords: ['seed script'], result: 'generate' },
  { requiredWords: ['list', 'endpoint'], result: 'simple' },
  { requiredWords: ['list all'], result: 'simple' },
  { requiredWords: ['brute force'], result: 'security' },
  { requiredWords: ['httponly'], result: 'security' },
  { requiredWords: ['cookie', 'not'], result: 'security' },
  { requiredWords: ['saml'], result: 'security' },
  { requiredWords: ['sso'], result: 'security' },
  { requiredWords: ['webhook', 'signature'], result: 'security' },
  { requiredWords: ['whitelisting'], result: 'security' },
  { requiredWords: ['whitelist'], result: 'security' },
  { requiredWords: ['audit', 'permission'], result: 'security' },
  { requiredWords: ['content security policy'], result: 'security' },
  { requiredWords: ['ssl'], result: 'security' },
  { requiredWords: ['certificate'], result: 'security' },
  { requiredWords: ['session'], blockedWords: ['test'], result: 'security' },
  { requiredWords: ['api key'], result: 'security' },
  { requiredWords: ['sanitization'], result: 'security' },
  { requiredWords: ['validation'], blockedWords: ['test', 'invalidation', 'cache'], result: 'security' },
  { requiredWords: ['encrypt'], result: 'security' },
  { requiredWords: ['no authentication'], result: 'security' },
  { requiredWords: ['secure'], result: 'security' },
  { requiredWords: ['explain'], result: 'simple' },
  { requiredWords: ['what'], result: 'simple' },
  { requiredWords: ['how does'], result: 'simple' },
  { requiredWords: ['cors error'], result: 'debug' },
  { requiredWords: ['truncated'], result: 'debug' },
  { requiredWords: ['off by one'], result: 'debug' },
  { requiredWords: ['infinite loop'], result: 'debug' },
  { requiredWords: ['stale'], result: 'debug' },
  { requiredWords: ['race condition'], result: 'debug' },
  { requiredWords: ['hangs'], result: 'debug' },
  { requiredWords: ['freezes'], result: 'debug' },
  { requiredWords: ['stopped running'], result: 'debug' },
  { requiredWords: ['keeps dropping'], result: 'debug' },
  { requiredWords: ['returns empty'], result: 'debug' },
  { requiredWords: ['returns 404'], result: 'debug' },
  { requiredWords: ['returns 500'], result: 'debug' },
  { requiredWords: ['not being applied'], result: 'debug' },
  { requiredWords: ['redirect loop'], result: 'debug' },
  { requiredWords: ['returning', 'wrong'], result: 'debug' },
  { requiredWords: ['wrong data'], result: 'debug' },
  { requiredWords: ['wrong result'], result: 'debug' },
  { requiredWords: ['unit test'], result: 'test' },
  { requiredWords: ['integration test'], result: 'test' },
  { requiredWords: ['write', 'test'], blockedWords: ['helper'], result: 'test' },
  { requiredWords: ['write', 'tests'], result: 'test' },
  { requiredWords: ['write', 'spec'], result: 'test' },
  { requiredWords: ['add', 'tests'], blockedWords: ['helper'], result: 'test' },
  { requiredWords: ['test coverage'], result: 'test' },
  { requiredWords: ['e2e test'], result: 'test' },
  { requiredWords: ['fix', 'test'], result: 'debug' },
  { requiredWords: ['test', 'slow'], result: 'debug' },
  { requiredWords: ['test', 'fail'], result: 'debug' },
  { requiredWords: ['build', 'broken'], result: 'debug' },
  { requiredWords: ['build', 'failing'], result: 'debug' },
  { requiredWords: ['refactor', 'error'], result: 'medium' },
  { requiredWords: ['improve', 'error'], result: 'medium' },
  { requiredWords: ['optimize', 'cache'], result: 'medium' },
  { requiredWords: ['design', 'system'], result: 'complex' },
  { requiredWords: ['design', 'architecture'], result: 'complex' },
  { requiredWords: ['design', 'database'], result: 'complex' },
  { requiredWords: ['design', 'api'], result: 'complex' },
  { requiredWords: ['design', 'microservice'], result: 'complex' },
  { requiredWords: ['plan', 'zero downtime'], result: 'complex' },
  { requiredWords: ['plan', 'strategy'], result: 'complex' },
  {
    requiredWords: ['design'],
    blockedWords: ['system', 'architecture', 'database', 'schema', 'api', 'service',
      'microservice', 'infrastructure', 'pipeline', 'plugin', 'distributed', 'queue',
      'cache', 'layer'],
    result: 'generate',
  },
  { requiredWords: ['scaffold'], result: 'generate' },
  { requiredWords: ['leak'], result: 'debug' },
  {
    requiredWords: ['set up'],
    blockedWords: ['vitest', 'jest', 'mocha', 'coverage', 'test'],
    result: 'complex',
  },
];

function applyTiebreakers(text: string, tfidfResult: TaskCategory): TaskCategory {
  const lower = text.toLowerCase();
  for (const rule of TIEBREAKER_RULES) {
    const allPresent = rule.requiredWords.every((w) => lower.includes(w));
    if (!allPresent) continue;
    const noneBlocked = !rule.blockedWords?.some((w) => lower.includes(w));
    if (!noneBlocked) continue;
    return rule.result;
  }
  return tfidfResult;
}

export function classifyTask(input: string): TaskCategory {
  return applyTiebreakers(input, scoreTfIdf(input));
}
