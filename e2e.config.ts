import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { codex } from '@e2e-dev/acp';
import { decisionExecutor } from '@e2e-dev/decision';
import { typeSafeAi } from '@ai-sdk/typesafe-ai';

// バグ入りアプリ(mutant)。1 mutant = 1 target = 1 ポート。
export const MUTANTS = [
  'none',
  'total_double_discount',
  'coupon_ignored',
  'shipping_hidden',
  'qty_label',
  'silent_failure',
  'wrong_item',
  'cancelled_copy',
  'contradiction',
] as const;

const BASE_PORT = 4100;
const viewport = { width: 1280, height: Number(process.env.VIEWPORT_H ?? 720) };

// 2 つの executor を登録する。実行時に `--agent codex|jev` で選ぶ(省略時は default = codex)。
//   codex: Codex(ChatGPT サブスクの `codex login`)。API キーは不要。
//   jev  : TypeSafe の決定モデル。環境変数 TYPESAFE_AI_API_KEY が必要(.env.example 参照)。
//          textModel は未設定: type 操作は提供されないので、入力は決定的コード(locator.fill)で行う。
const codexExecutor = codex();
const jevExecutor = decisionExecutor({
  model: typeSafeAi.decisionModel('jev-latest'),
  vision: process.env.VISION === '1',
  minProbability: process.env.MIN_PROB ? Number(process.env.MIN_PROB) : 0,
  minConfidence: process.env.MIN_CONF ? Number(process.env.MIN_CONF) : 0,
});

// ミューテーション実行用のターゲット。APP_FILE で、生成したミュータントのサーバーに差し替える(指定時のみ有効)。
const generatedTargets = process.env.APP_FILE
  ? [
      {
        name: 'generated',
        engine: web({ viewport }),
        app: {
          url: `http://127.0.0.1:${BASE_PORT + MUTANTS.length}`,
          command: {
            executable: 'bun',
            args: [process.env.APP_FILE],
            env: { PORT: String(BASE_PORT + MUTANTS.length), BUG: 'none' },
          },
        },
      },
    ]
  : [];

export default {
  agents: {
    default: { executor: codexExecutor },
    codex: { executor: codexExecutor },
    jev: { executor: jevExecutor },
  },
  targets: [
    ...MUTANTS.map((bug, i) => ({
      name: bug,
      engine: web({ viewport }),
      app: {
        url: `http://127.0.0.1:${BASE_PORT + i}`,
        command: {
          executable: 'bun',
          args: ['app/server.mjs'],
          env: { PORT: String(BASE_PORT + i), BUG: bug },
        },
      },
    })),
    ...generatedTargets,
  ],
} satisfies E2EConfig;
