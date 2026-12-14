/* ----------------------------------------------------------------------------
// File : app\components\editor\_com.ts
// ----------------------------------------------------------------------------
// [ app > components > editor > * ]
import {} from '~/components/editor/_com';
----------------------------------------------------------------------------- */

// NOTE: @pdfme/* は実行時に import しない（型のみ）。
//       pdfme 本体は数MBあるため、エディタ側で動的 import して初回描画をブロックしない。
import type { Template, Font } from "@pdfme/common";

export const FontName = {
  ipag: "ipag.ttf",
  ipagp: "ipagp.ttf",
} as const;

// ----------------------------------------------------------------------------
// フォント

const fetchFontData = async (fileName: string): Promise<ArrayBuffer> => {
  // 同一オリジンから取得する（APP_URL の設定値やアクセス元ホスト名に依存させない）
  const res = await fetch(`/assets/font/${fileName}`, { cache: "force-cache" });
  if (!res.ok) {
    throw new Error(`フォントの取得に失敗しました: ${fileName} (${res.status})`);
  }
  return await res.arrayBuffer();
};

let fontPromise: Promise<Font> | null = null;

/**
 * pdfme に渡すフォント定義を取得する
 * - pdfme v6 は localhost / プライベートIP の URL からのフォント取得を拒否するため、
 *   アプリ側で取得したバイナリを data に直接渡す
 * - 取得はアプリ内で1回だけ（Designer 再生成時も再ダウンロードしない）
 */
export const GetFont = (): Promise<Font> => {
  if (fontPromise === null) {
    const p: Promise<Font> = Promise.all([
      fetchFontData(FontName.ipag),
      fetchFontData(FontName.ipagp),
    ])
      .then(([ipag, ipagp]) => ({
        ipag: { data: ipag, fallback: true },
        ipagp: { data: ipagp },
      }))
      .catch((err) => {
        // 失敗時は次回呼び出しで再試行できるようにする
        fontPromise = null;
        throw err;
      });
    fontPromise = p;
    return p;
  }
  return fontPromise;
};

// ----------------------------------------------------------------------------
// テンプレート / meta

export interface PdfTemplateListRow {
  targetList: string[];
  span: number;
  count: number;
}

export const InitPdfTemplateListRow = (): PdfTemplateListRow => {
  return {
    targetList: [],
    span: 10,
    count: 1,
  };
};

export interface PdfTemplateMeta {
  note: string;
  updateAt: string | null;
  list: PdfTemplateListRow[];
}
export const InitPdfTemplateMeta = (): PdfTemplateMeta => {
  return {
    note: "",
    updateAt: null,
    list: [],
  };
};

export interface PdfTemplate extends Template {
  basePdf: any;
}

export type PdfSchema = PdfTemplate["schemas"][number][number];

export const InitPdfTemplate = (arg?: { basePdf?: string }): PdfTemplate => {
  const basePdf = arg?.basePdf ?? {
    width: 210,
    height: 297,
    padding: [0, 0, 0, 0],
  };
  return {
    meta: {
      note: "",
      updateAt: null,
      list: [],
    },
    basePdf: basePdf,
    schemas: [[]],
  };
};

/**
 * 任意のテンプレートデータを型チェックして適切な状態で返却する
 */
export const SetTemplateTypeSafe = (
  _template: any
): { template: PdfTemplate; meta: PdfTemplateMeta } => {
  const template = InitPdfTemplate();
  const meta = InitPdfTemplateMeta();
  if ("basePdf" in _template) {
    template.basePdf = _template.basePdf;
  }
  if ("schemas" in _template) {
    template.schemas = _template.schemas;
  }
  if ("pdfmeVersion" in _template) {
    template.pdfmeVersion = _template.pdfmeVersion;
  }
  if ("meta" in _template && _template.meta) {
    if ("note" in _template.meta) {
      meta.note = _template.meta.note;
    }
    if ("updateAt" in _template.meta) {
      meta.updateAt = _template.meta.updateAt;
    }
    if ("list" in _template.meta && Array.isArray(_template.meta.list)) {
      meta.list = _template.meta.list;
    }
  }
  return { template, meta };
};

// ----------------------------------------------------------------------------
// リスト生成

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 基準要素名(例: "price0") からキー部分(例: "price")を取り出す */
export const ListBaseKey = (targetName: string) => targetName.replace(/0$/, "");

/**
 * キー(例: "price")の連番要素(price1, price2...)か判定する
 * ※ 前方一致ではなく「キー + 数字のみ」で判定するため、
 *   "price" と "priceTax" のような名前が前方一致するリスト同士を巻き込まない
 */
const isFollowerOf = (name: string, baseKey: string) =>
  new RegExp(`^${escapeRegExp(baseKey)}[0-9]+$`).test(name) &&
  name !== baseKey + "0";

const round = (v: number) => Math.round(v * 10000) / 10000;

/**
 * meta.list の定義に従ってリスト要素（基準要素 *0 の複製）を再生成した schema を返す
 * - 基準要素の配列内の位置（重なり順）は維持し、その直後に複製を並べる
 * - removeKeys: 複製を削除する(リスト管理から外す)キー。基準要素 *0 は残す
 */
export const BuildListSchema = (
  schema: PdfSchema[],
  list: PdfTemplateListRow[],
  removeKeys: string[] = []
): PdfSchema[] => {
  const targets = new Map<string, PdfTemplateListRow>();
  list.forEach((row) => {
    row.targetList.forEach((targetName) => {
      if (!schema.some((s) => s.name === targetName)) {
        console.info("リストの基準要素が見つかりません。Name:" + targetName);
        return;
      }
      targets.set(targetName, row);
    });
  });
  const followerKeys = [
    ...removeKeys,
    ...[...targets.keys()].map((name) => ListBaseKey(name)),
  ];

  const result: PdfSchema[] = [];
  schema.forEach((s) => {
    // 既存の複製要素は一旦すべて除外（基準要素から作り直す）
    if (followerKeys.some((key) => isFollowerOf(s.name, key))) return;
    result.push(s);
    const row = targets.get(s.name);
    if (!row) return;
    const baseKey = ListBaseKey(s.name);
    for (let i = 1; i < row.count; i++) {
      const copy: PdfSchema = JSON.parse(JSON.stringify(s));
      copy.name = baseKey + String(i);
      copy.position = {
        x: s.position.x,
        y: round(s.position.y + row.span * i),
      };
      result.push(copy);
    }
  });
  return result;
};

/** キー順に依存しない比較用の文字列化 */
export const StableStringify = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((v) => StableStringify(v)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${StableStringify(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};
