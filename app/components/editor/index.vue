<script setup lang="ts">
/* ----------------------------------------------------------------------------
// File : app\components\editor\index.vue
// ----------------------------------------------------------------------------
// Component : Editor   
// search-key-word: EditorEditor
---------------------------------------------------------------------------- */

// ----------------------------------------------------------------------------
import { useFileDialog, useLocalStorage } from "@vueuse/core";
import type { Designer } from "@pdfme/ui";
// ----------------------------------------------------------------------------
import { ObjectCopy, ObjectCompare } from "nuxt-hs-ui/utils/object";
import { Dayjs } from "nuxt-hs-ui/utils/dayjs";
import {
  type ModalControl,
  InitModalControl,
  InitModals,
} from "nuxt-hs-ui/utils/modal";
// ----------------------------------------------------------------------------
import { FileToText, FileToDataUrl } from "#shared/com/index";
// ----------------------------------------------------------------------------
import {
  GetFont,
  InitPdfTemplate,
  SetTemplateTypeSafe,
  type PdfTemplate,
  type PdfTemplateListRow,
  InitPdfTemplateMeta,
  type PdfTemplateMeta,
  InitPdfTemplateListRow,
  BuildListSchema,
  ListBaseKey,
  StableStringify,
} from "./_com";
// ----------------------------------------------------------------------------
// pdfme 本体(React/antd/pdf.js を含み数MB)は動的 import で別チャンクにする。
// 画面の初期描画をブロックせず、フォント取得と並行してダウンロードを開始する。
const loadPdfme = () =>
  Promise.all([import("@pdfme/ui"), import("@pdfme/schemas")]);
let pdfmePromise: ReturnType<typeof loadPdfme> | null = null;
const getPdfme = () => {
  if (pdfmePromise === null) {
    pdfmePromise = loadPdfme().catch((err) => {
      pdfmePromise = null;
      throw err;
    });
  }
  return pdfmePromise;
};
if (import.meta.client) {
  // セットアップ時点で先行取得（エラーは generateDesigner 側で扱う）
  getPdfme().catch(() => {});
  GetFont().catch(() => {});
}
// ----------------------------------------------------------------------------
const targetElm = ref<HTMLElement | null>(null);
// ----------------------------------------------------------------------------
const Toast = useHsToast();
// --------------------------------------------------------
const designer = shallowRef<Designer | null>(null);
const isLoading = ref(true);
const loadError = ref("");
// --------------------------------------------------------
const fileName = ref("sample");
const metaData = ref(InitPdfTemplateMeta());
const metaDiff = shallowRef(InitPdfTemplateMeta());
const templateData = ref(InitPdfTemplate());
const templateDiff = shallowRef(InitPdfTemplate());

/** データ更新の有無 */
const hasChange = computed(() => {
  return (
    !ObjectCompare(metaData.value, metaDiff.value) ||
    !ObjectCompare(templateData.value, templateDiff.value)
  );
});
const refleshTemplateData = () => {
  if (!designer.value) return;
  templateData.value = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
};
const setData = (template: PdfTemplate, meta: PdfTemplateMeta) => {
  metaData.value = ObjectCopy(meta);
  metaDiff.value = ObjectCopy(meta);
  templateData.value = ObjectCopy(template);
  templateDiff.value = ObjectCopy(template);
};

// --------------------------------------------------------
// デザイナー系

let generateSeq = 0;
/** デザイナーを生成 */
const generateDesigner = async (
  template: PdfTemplate | undefined = undefined
) => {
  const seq = ++generateSeq;
  isLoading.value = true;
  loadError.value = "";
  try {
    const [[{ Designer }, { text, barcodes, image }], font] = await Promise.all(
      [getPdfme(), GetFont()]
    );
    // 待機中に別の生成要求が来た場合は古い要求を破棄
    if (seq !== generateSeq) return;
    await designerDestroy();
    await nextTick();
    if (targetElm.value === null) {
      throw new Error("Designer用のHTML Elementが捕捉できませんでした");
    }
    const d = new Designer({
      domContainer: targetElm.value,
      template: ObjectCopy(template ?? InitPdfTemplate()),
      // NOTE: font はバイナリを含むため ObjectCopy(JSON) しないこと
      options: { font, lang: "ja", zoomLevel: 1, sidebarOpen: true },
      plugins: {
        text: text,
        "QR Code": barcodes.qrcode,
        Image: image,
      },
    });
    /** デザイナー側からのテンプレート変更イベント */
    d.onChangeTemplate((t) => {
      templateData.value = ObjectCopy(t) as PdfTemplate;
      scheduleAutoSync();
    });
    designer.value = d;
  } catch (err) {
    console.error("generateDesigner", err);
    loadError.value = err instanceof Error ? err.message : String(err);
    Toast.Error(loadError.value, "エディタの初期化に失敗しました", 5000);
  } finally {
    if (seq === generateSeq) isLoading.value = false;
  }
};

/** デザイナーを破棄 */
const designerDestroy = async () => {
  if (designer.value !== null) {
    designer.value.destroy();
    designer.value = null;
  }
};

/**
 * デザイナーのテンプレートを差し替える
 * - 表示中のページと選択状態を維持する
 */
const applyTemplate = (template: PdfTemplate) => {
  const d = designer.value;
  if (d === null) return;
  let selected: { name: string; pageIndex: number }[] = [];
  try {
    selected = d.getSelectedSchemas().map((s) => ({
      name: s.name,
      pageIndex: s.pageIndex,
    }));
  } catch {
    selected = [];
  }
  d.updateTemplate(ObjectCopy(template), { page: d.getPageCursor() });
  if (selected.length > 0) restoreSelection(d, selected);
};

/**
 * 選択状態を復元する
 * - updateTemplate 後、pdfme(React) 側はベースPDFの読込等を非同期で行うため、
 *   選択が反映されるまで短い間隔で再試行する
 */
const restoreSelection = (
  d: Designer,
  selected: { name: string; pageIndex: number }[],
  retry = 20
) => {
  setTimeout(() => {
    if (designer.value !== d) return;
    try {
      d.selectSchemas(selected, { scroll: false });
      if (d.getSelectedSchemas().length > 0) return;
    } catch {
      // 選択復元は失敗しても編集に影響しない
    }
    if (retry > 0) restoreSelection(d, selected, retry - 1);
  }, 50);
};

// --------------------------------------------------------
// List系

/**
 * meta.list の定義に従ってリスト要素を再生成し、デザイナーへ反映する
 * - 変化がない場合はデザイナーを更新しない（Undo履歴・選択状態を維持）
 * @param removeKeys 複製を削除するキー（基準要素 *0 は残る）
 */
const syncList = (removeKeys: string[] = []) => {
  const d = designer.value;
  if (d === null) return;
  try {
    const template = d.getTemplate() as PdfTemplate;
    const firstPage = template.schemas[0];
    if (!firstPage) return;
    const next = BuildListSchema(firstPage, metaData.value.list, removeKeys);
    if (StableStringify(next) === StableStringify(firstPage)) {
      refleshTemplateData();
      return;
    }
    applyTemplate({ ...template, schemas: [next, ...template.schemas.slice(1)] });
  } catch (err) {
    console.error("syncList", err);
  }
};

// --------------------------------------------------------
// 基準要素への自動追従

/** 基準要素の変更に合わせてリスト要素を自動で再生成する */
const autoFollow = useLocalStorage("pdfme-editor:auto-follow", true);
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncPending = false;
let isPointerDown = false;

const isEditingInDesigner = () => {
  const active = document.activeElement;
  if (!active || !targetElm.value?.contains(active)) return false;
  return active.matches(
    "input, textarea, select, [contenteditable=''], [contenteditable='true']"
  );
};

const scheduleAutoSync = () => {
  if (!autoFollow.value || metaData.value.list.length === 0) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(runAutoSync, 200);
};

const runAutoSync = () => {
  autoSyncTimer = null;
  // ドラッグ中・プロパティ入力中は、テンプレートを差し替えると操作が中断されるため後回し
  if (isPointerDown || isEditingInDesigner()) {
    autoSyncPending = true;
    return;
  }
  autoSyncPending = false;
  syncList();
};

const resumeAutoSync = () => {
  if (!autoSyncPending) return;
  // focusout 直後は activeElement が確定していないため1フレーム待つ
  requestAnimationFrame(() => scheduleAutoSync());
};

watch(autoFollow, (v) => {
  if (v) syncList();
});

onMounted(() => {
  const onPointerDown = () => (isPointerDown = true);
  const onPointerUp = () => {
    isPointerDown = false;
    resumeAutoSync();
  };
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("focusout", resumeAutoSync, true);
  onBeforeUnmount(() => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("focusout", resumeAutoSync, true);
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
  });
});

/**
 *  要素のうちListに含まれるもの
 */
const selectedItemList = computed<string[]>(() => {
  return metaData.value.list.reduce((ret, row) => {
    ret.push(...row.targetList);
    return ret;
  }, [] as string[]);
});

/**
 * List管理していないschema要素のリスト
 * - List管理化できる要素の名称に指定がある
 * - 名称ルール：「数値以外＋0」となっていること
 */
const unSelectedItemList = computed<{ id: string; text: string }[]>(() => {
  if (!designer.value) return [];
  const template = templateData.value;
  if (template.schemas.length === 0) return [];
  const schema = template.schemas[0];
  if (!schema) return [];
  const excludeList = selectedItemList.value;
  return schema
    .reduce((ret, row) => {
      if (row.type !== "text") return ret;
      if (/[^0-9０-９]0$/.test(row.name) && !excludeList.includes(row.name)) {
        ret.push({ id: row.name, text: row.name });
      }
      return ret;
    }, [] as { id: string; text: string }[])
    .sort((a, b) => {
      if (a.text > b.text) {
        return 1;
      } else if (a.text < b.text) {
        return -1;
      }
      return 0;
    });
});

// --------------------------------------------------------
/** リストグループを削除 */
const removeListItem = (row: PdfTemplateListRow, index: number) => {
  metaData.value.list = metaData.value.list.filter((_, i) => i !== index);
  syncList(row.targetList.map((name) => ListBaseKey(name)));
};

/** リストグループの追加 */
const addListItem = () => {
  metaData.value.list.push(InitPdfTemplateListRow());
};
// --------------------------------------------------------

/** targetListに項目を追加する */
const targetListAdd = (row: PdfTemplateListRow, value: string | null) => {
  if (value === null) return;
  const list = ObjectCopy(row.targetList);
  list.push(value);
  row.targetList = list.sort();
  syncList();
};

/** targetListに追加済の項目を削除する */
const targetListItemRemove = (row: PdfTemplateListRow, name: string) => {
  row.targetList = row.targetList.filter((key) => key !== name);
  syncList([ListBaseKey(name)]);
};

// --------------------------------------------------------
// --------------------------------------------------------
// ファイル操作系

// テンプレート変更
const {
  open: jsonFileSelect,
  onChange: onChangeJsonFileSelect,
  reset: resetJsonFileSelect,
} = useFileDialog({
  accept: ".json",
  directory: false,
});

onChangeJsonFileSelect(async (files) => {
  try {
    if (!files || files?.length === 0) return;
    const file = files[0];
    if (!file) return;
    const text = await FileToText(file);
    const templateJson = JSON.parse(text);
    const { template, meta } = SetTemplateTypeSafe(templateJson);
    fileName.value = file.name.replace(/\.json$/, "");
    setData(template, meta);
    await generateDesigner(template);
    // pdfme のバージョン情報等が付与された状態を変更前の基準とする
    if (designer.value) {
      const t = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
      templateData.value = t;
      templateDiff.value = ObjectCopy(t);
    }
  } catch (err) {
    console.error("onChangeJsonFileSelect", err);
    Toast.Error("JSONファイルを読み込めませんでした", "テンプレート変更", 3000);
  } finally {
    resetJsonFileSelect();
  }
});

const {
  open: basePdfFileSelect,
  onChange: onChangeBasePdfSelect,
  reset: resetBasePdfSelect,
} = useFileDialog({
  accept: "application/pdf",
  directory: false,
});

// BasePDFの変更
onChangeBasePdfSelect(async (files) => {
  try {
    if (!files || files?.length === 0) return;
    const file = files[0];
    if (!file) return;
    const dataUrl = await FileToDataUrl(file);
    if (!designer.value) return;
    const template = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
    template.basePdf = dataUrl;
    applyTemplate(template);
  } catch (err) {
    console.error("onChangeBasePdfSelect", err);
  } finally {
    resetBasePdfSelect();
  }
});

const downloadTemplateJson = () => {
  if (!designer.value) return;
  // リスト要素を最新の基準要素に揃えてから出力する
  syncList();
  const template = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
  metaData.value.updateAt = Dayjs().format("");
  template.meta = ObjectCopy(metaData.value);
  const fileText = JSON.stringify(template, null, 3);
  const blob = new Blob([fileText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.setAttribute("href", url);
  a.setAttribute("download", fileName.value + ".json");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setData(template, metaData.value);
};
// --------------------------------------------------------
// --------------------------------------------------------
onMounted(async () => {
  await nextTick();
  generateDesigner();
});
onBeforeUnmount(() => {
  generateSeq++;
  designerDestroy();
});
// --------------------------------------------------------
const overlayIsOpen = ref(false);
const openOverlay = () => {
  if (!designer.value) return;
  refleshTemplateData();
  overlayIsOpen.value = true;
};
const closeOverlay = () => {
  if (!designer.value) return;
  overlayIsOpen.value = false;
  syncList();
};
const manualFlush = () => {
  syncList();
};

// --------------------------------------------------------
// [ Modal ]
interface Modal {
  typesDisplay: ModalControl;
}
const modal = reactive<Modal>({
  typesDisplay: InitModalControl(),
});
onMounted(() => InitModals(modal, nextTick));
modal.typesDisplay.showBefore = () => {
  manualFlush();
};

// --------------------------------------------------------
// 遷移ガード
onMounted(() => {
  const handler = (e: BeforeUnloadEvent) => {
    const hasUnsavedChanges = hasChange.value; //
    if (hasUnsavedChanges) {
      e.preventDefault();
      e.returnValue = ""; // Chromeなどでは空文字でOK
    }
  };
  window.addEventListener("beforeunload", handler);
  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", handler);
  });
});
</script>

<template>
  <div class="h-full relative">
    <div class="py-2 h-[60px] grid grid-cols-6 gap-2 px-2">
      <Btn
        theme="link"
        class="bg-white col-span-1"
        size="s"
        @click="jsonFileSelect()"
      >
        テンプレート変更
      </Btn>
      <div class="col-span-1">
        <TextBox v-model:data="fileName" label="ファイル名(.json)" />
      </div>
      <Btn
        theme="link"
        class="bg-white col-span-1"
        size="s"
        @click="basePdfFileSelect()"
      >
        <i class="fa-solid fa-file-pdf"></i>ベースPDF変更
      </Btn>
      <Btn
        theme="accent1"
        class="bg-white col-span-1"
        size="s"
        @click="manualFlush"
      >
        <i class="fa-solid fa-bolt"></i>反映
      </Btn>
      <Btn
        theme="download"
        class="bg-white col-span-1"
        size="s"
        :disabled="!hasChange"
        @click="downloadTemplateJson"
      >
        <i class="fa-solid fa-cloud-arrow-down"></i>ダウンロード
      </Btn>
      <Btn
        theme="link"
        class="bg-white col-span-1"
        size="s"
        @click="openOverlay()"
      >
        <i class="fa-solid fa-bars mr-3"></i>
        Menu
      </Btn>
    </div>
    <div class="relative h-full max-h-[calc(100%-70px)]">
      <!-- pdfme(React) のマウント先。Vue の子要素は置かないこと -->
      <div ref="targetElm" class="h-full"></div>
      <div
        v-if="isLoading || loadError"
        class="absolute inset-0 flex items-center justify-center bg-back1/80"
      >
        <div v-if="loadError" class="text-error text-center px-4">
          <div class="font-semibold">エディタの初期化に失敗しました</div>
          <div class="text-sm mt-1 break-all">{{ loadError }}</div>
          <Btn
            theme="link"
            class="bg-white mt-3"
            size="s"
            @click="generateDesigner(templateData)"
          >
            再試行
          </Btn>
        </div>
        <div v-else class="flex items-center gap-3 text-main1">
          <i class="fa-solid fa-spinner fa-spin text-xl"></i>
          <span>エディタを読み込み中...</span>
        </div>
      </div>
    </div>
    <!--  -->
    <Teleport to="body">
      <div class="fixed bottom-0 left-0 p-2 bg-white/70 rounded-tr-md">
        <Btn
          variant="outlined"
          theme="link"
          class="bg-white"
          size="s"
          @click.stop="modal.typesDisplay.show()"
        >
          型定義
        </Btn>
      </div>
      <div
        class="fixed inset-0 bg-blue-600/5"
        :class="overlayIsOpen ? '' : 'opacity-0 pointer-events-none'"
        @click.stop="closeOverlay()"
      ></div>
      <div
        class="fixed right-0 top-0 bottom-0 w-[400px] bg-back1 transition-all"
        :class="overlayIsOpen ? '' : 'translate-x-[100%]'"
      >
        <div class="p-2 flex flex-col max-h-full">
          <div class="flex-c gap-1">
            <Btn
              variant="outlined"
              theme="dark"
              class="bg-white w-[3em]"
              @click.stop="closeOverlay()"
            >
              <i class="fa-solid fa-angle-right"></i>
            </Btn>
            <div class="font-semibold ml-2">meta/リスト操作</div>
          </div>
          <div class="h-[1px] bg-main0 mt-2"></div>
          <div class="px-1 mt-2">備考</div>
          <div class="px-1">
            <Textarea v-model:data="metaData.note" />
          </div>
          <div class="h-[1px] bg-main0 my-4"></div>
          <label class="flex items-start gap-2 px-1 mb-3 cursor-pointer">
            <input
              v-model="autoFollow"
              type="checkbox"
              class="mt-1 accent-accent1"
            />
            <span>
              <span class="font-semibold">基準要素(*0)に自動追従</span>
              <span class="block text-xs text-dark/70">
                基準要素を移動・変更すると、リスト要素を自動で再生成します。
                OFF の場合は「反映」ボタンで手動反映します。
              </span>
            </span>
          </label>
          <div class="mt-">
            <Btn
              variant="outlined"
              theme="accent1"
              class="bg-white w-full"
              @click.stop="addListItem()"
            >
              リスト追加
            </Btn>
          </div>
          <div class="flex flex-col gap-4 mt-2 overflow-y-scroll">
            <template v-for="(row, index) in metaData.list" :key="index">
              <div class="list-group-item border-accent1 bg-theme2">
                <div class="flex gap-1 -group">
                  <Btn
                    variant="outlined"
                    theme="accent1"
                    class="flex-none min-w-[2em] bg-white"
                    @click.stop="removeListItem(row, index)"
                  >
                    <i class="fa-solid fa-xmark"></i>
                  </Btn>
                  <ValueBox
                    v-model:data="row.count"
                    label="count"
                    :min="1"
                    :max="999"
                    :step="1"
                    :nullable="false"
                    :is-show-btn-control="true"
                    class="flex-1"
                    @value-change="syncList()"
                  />
                  <ValueBox
                    v-model:data="row.span"
                    label="span"
                    :min="0"
                    :max="50"
                    :step="0.01"
                    :nullable="false"
                    unit="mm"
                    :digits="2"
                    :is-show-btn-control="true"
                    class="flex-1"
                    @value-change="syncList()"
                  />
                </div>
                <Select
                  :data="null"
                  class="mt-1"
                  label="リスト対象追加"
                  :require="false"
                  :disabled="unSelectedItemList.length === 0"
                  :list="unSelectedItemList"
                  @update:data="(value) => targetListAdd(row, value)"
                />
                <ul
                  v-if="row.targetList.length > 0"
                  class="flex flex-col gap-0 mt-1 ml-4 bg-white border border-main2"
                >
                  <div
                    v-for="(targetName, index2) in row.targetList"
                    :key="index2"
                    class="flex-c px-2 cursor-pointer hover:bg-error/10"
                    :class="index2 !== 0 ? 'border-t border-main1 ' : ''"
                    @click="targetListItemRemove(row, targetName)"
                  >
                    <div class="flex-1">{{ targetName }}</div>
                    <span class="px-2 py-1 text-error">
                      <i class="fa-solid fa-xmark"></i>
                    </span>
                  </div>
                </ul>
              </div>
            </template>
          </div>
        </div>
      </div>
    </Teleport>
    <EditorTypesDisplay
      :modal-control="modal.typesDisplay"
      :template="templateData"
    />
  </div>
</template>
