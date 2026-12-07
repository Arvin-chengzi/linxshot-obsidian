/** Strings for the plugin's own settings and notices; the viewer's are in
 * src/capture-viewer-strings.ts. Obsidian's language is moment's locale (en, zh, zh-tw, ja, ko). */
const STRINGS = {
  en: {
    receiveHeading: 'Receive captures from the browser',
    receiveDescription: 'In the Linxshot browser extension, “Send to Obsidian” saves the capture straight into this vault. Obsidian must be open on this computer. If several vaults are open, the capture goes to the one you used last.',
    folder: 'Folder',
    folderDescription: 'Where received captures are saved. Leave empty for the vault’s root.',
    createNote: 'Create a note for each capture',
    createNoteDescription: 'Writes the companion note next to the capture, so its address and text are searchable.',
    status: 'Connection',
    listening: 'Ready on 127.0.0.1:{port}',
    failed: 'Could not start: ports 41622–41629 are in use.',
    desktopOnly: 'Only available in Obsidian for desktop.',
    starting: 'Starting…',
    received: 'Linxshot: saved {name}',
  },
  zh_CN: {
    receiveHeading: '接收浏览器发来的截图',
    receiveDescription: '在 Linxshot 浏览器扩展里点「发送到 Obsidian」，截图会直接存进这个库。发送时这台电脑上的 Obsidian 需要开着；同时开了几个库时，存进你最近用过的那个。',
    folder: '文件夹',
    folderDescription: '收到的截图存在哪里。留空就存在库的根目录。',
    createNote: '为每张截图创建笔记',
    createNoteDescription: '在截图旁边生成配套笔记，网址和文字可以被搜索。',
    status: '连接状态',
    listening: '已就绪：127.0.0.1:{port}',
    failed: '无法启动：41622–41629 端口都被占用。',
    desktopOnly: '只在电脑版 Obsidian 上可用。',
    starting: '正在启动…',
    received: 'Linxshot：已保存 {name}',
  },
  zh_TW: {
    receiveHeading: '接收瀏覽器傳來的截圖',
    receiveDescription: '在 Linxshot 瀏覽器擴充功能裡點「傳送到 Obsidian」，截圖會直接存進這個儲存庫。傳送時這台電腦上的 Obsidian 需要開著；同時開了幾個儲存庫時，存進你最近用過的那個。',
    folder: '資料夾',
    folderDescription: '收到的截圖存在哪裡。留空就存在儲存庫的根目錄。',
    createNote: '為每張截圖建立筆記',
    createNoteDescription: '在截圖旁邊產生配套筆記，網址和文字可以被搜尋。',
    status: '連線狀態',
    listening: '已就緒：127.0.0.1:{port}',
    failed: '無法啟動：41622–41629 連接埠都被佔用。',
    desktopOnly: '只在電腦版 Obsidian 上可用。',
    starting: '正在啟動…',
    received: 'Linxshot：已儲存 {name}',
  },
  ja_JP: {
    receiveHeading: 'ブラウザーからキャプチャを受け取る',
    receiveDescription: 'Linxshot ブラウザー拡張機能の「Obsidian に送る」で、キャプチャがこの保管庫に直接保存されます。このパソコンで Obsidian を開いておく必要があります。複数の保管庫が開いているときは、最後に使った保管庫に保存されます。',
    folder: 'フォルダー',
    folderDescription: '受け取ったキャプチャの保存先。空欄なら保管庫の最上位に保存します。',
    createNote: 'キャプチャごとにノートを作成',
    createNoteDescription: 'キャプチャの隣にノートを作成し、アドレスとテキストを検索できるようにします。',
    status: '接続',
    listening: '準備完了：127.0.0.1:{port}',
    failed: '起動できません：ポート 41622–41629 が使用中です。',
    desktopOnly: 'デスクトップ版の Obsidian でのみ使えます。',
    starting: '起動中…',
    received: 'Linxshot：{name} を保存しました',
  },
  ko_KR: {
    receiveHeading: '브라우저에서 캡처 받기',
    receiveDescription: 'Linxshot 브라우저 확장 프로그램에서 “Obsidian으로 보내기”를 누르면 캡처가 이 보관소에 바로 저장됩니다. 이 컴퓨터에서 Obsidian이 열려 있어야 합니다. 여러 보관소가 열려 있으면 마지막으로 사용한 보관소에 저장됩니다.',
    folder: '폴더',
    folderDescription: '받은 캡처를 저장할 위치입니다. 비워 두면 보관소 최상위에 저장합니다.',
    createNote: '캡처마다 노트 만들기',
    createNoteDescription: '캡처 옆에 노트를 만들어 주소와 텍스트를 검색할 수 있게 합니다.',
    status: '연결',
    listening: '준비됨: 127.0.0.1:{port}',
    failed: '시작할 수 없습니다: 41622–41629 포트가 모두 사용 중입니다.',
    desktopOnly: '데스크톱용 Obsidian에서만 사용할 수 있습니다.',
    starting: '시작하는 중…',
    received: 'Linxshot: {name} 저장됨',
  },
} as const;

export type PluginStrings = { [K in keyof typeof STRINGS.en]: string };

export function pluginStringsFor(lang: string | null): PluginStrings {
  const key = (lang ?? '').replace('-', '_');
  if (key in STRINGS) return STRINGS[key as keyof typeof STRINGS];
  if (/^zh_(TW|HK|MO|Hant)/i.test(key)) return STRINGS.zh_TW;
  const base = key.split('_')[0].toLowerCase();
  return base === 'zh' ? STRINGS.zh_CN : base === 'ja' ? STRINGS.ja_JP : base === 'ko' ? STRINGS.ko_KR : STRINGS.en;
}
