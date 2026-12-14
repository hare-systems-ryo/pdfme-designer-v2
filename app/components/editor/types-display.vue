<script setup lang="ts">
/* ----------------------------------------------------------------------------
// File : app\components\editor\types-display.vue
// ----------------------------------------------------------------------------
// Component : EditorTypesDisplay   
// search-key-word: EditorTypesDisplayEditorTypesDisplay
---------------------------------------------------------------------------- */

// [ nuxt-hs-ui ]
import type { ModalControl } from "nuxt-hs-ui/utils/modal";

import type { PdfTemplate } from "~/components/editor/_com";
import { CopyText } from "~/components-lib/com";

interface Props {
  modalControl: ModalControl;
  template: PdfTemplate;
}
const props = withDefaults(defineProps<Props>(), {});

const keys = computed(() => {
  const schemas = props.template.schemas;
  if (schemas.length === 0) return [];
  const schema = schemas[0];
  if (!schema) return [];
  return schema
    .reduce((ret, row) => {
      if (!["text", "qrcode", "image"].includes(row.type)) return ret;
      ret.push({
        type: row.type as "text" | "qrcode" | "image",
        name: row.name,
      });
      return ret;
    }, [] as { type: "text" | "qrcode" | "image"; name: string }[])
    // オブジェクト配列のため名称で明示的にソートする（引数なし sort() では並ばない）
    .sort((a, b) => (a.name > b.name ? 1 : a.name < b.name ? -1 : 0));
});

const interfaceText = computed(() => {
  const interfaceText = `/* ----------------------------------------------------------------------------
// File :  _types.ts
---------------------------------------------------------------------------- */

export type InputRow = {
\t${keys.value
    .map(
      (row) => `'${row.name}': string${row.type === "image" ? " | null" : ""};`
    )
    .join("\n\t")}
};

export type Inputs = InputRow[];

export const InitInputRow = () :InputRow => {
  return {
\t\t${keys.value
    .map((row) => `'${row.name}': ${row.type === "image" ? "null," : "``,"}`)
    .join("\n\t\t")}
  };
};`;
  return interfaceText;
});

const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;
const copy = async () => {
  const ok = await CopyText(interfaceText.value, false);
  if (!ok) return;
  copied.value = true;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => (copied.value = false), 1500);
};
onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <Modal
    :show="props.modalControl.isShow"
    closeable
    :mounted="false"
    @close="props.modalControl.close()"
  >
    <div
      class="mx-auto my-[8dvh] flex max-h-[84dvh] w-[min(960px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl shadow-slate-900/20 ring-1 ring-slate-200"
    >
      <!-- Header -->
      <div class="flex flex-none items-center gap-3 border-b border-slate-200 px-5 py-3.5">
        <div
          class="flex size-8 items-center justify-center rounded-lg bg-main4/50 text-main1"
        >
          <i class="fa-solid fa-code text-sm"></i>
        </div>
        <div class="min-w-0 flex-1">
          <div class="font-semibold text-slate-800">入力データの型定義</div>
          <div class="text-xs text-slate-500">
            1ページ目の text / qrcode / image 要素 {{ keys.length }} 件から生成
          </div>
        </div>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-2 rounded-lg bg-main1 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-main0"
          @click="copy()"
        >
          <i class="fa-solid" :class="copied ? 'fa-check' : 'fa-copy'"></i>
          {{ copied ? "コピーしました" : "コピー" }}
        </button>
        <button
          type="button"
          class="flex size-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          title="閉じる"
          @click="props.modalControl.close()"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <!-- Code -->
      <div class="min-h-0 flex-1 overflow-auto bg-slate-900">
        <div class="flex items-center gap-2 border-b border-white/5 px-5 py-2 text-xs text-slate-400">
          <i class="fa-regular fa-file-code"></i>
          _types.ts
        </div>
        <pre
          class="px-5 py-4 font-mono text-[13px] leading-relaxed text-slate-100 tab-size-[2]"
        ><code>{{ interfaceText }}</code></pre>
      </div>
    </div>
  </Modal>
</template>
