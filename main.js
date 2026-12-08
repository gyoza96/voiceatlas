const SVG_NS = "http://www.w3.org/2000/svg";

const escapeHTML = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function resolveAudioSource(source) {
  const value = String(source || "").trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return value;

  const relativePath = value.replace(/^\.\//, "");
  if (relativePath.startsWith("public/audio/")) return `/${relativePath}`;
  if (relativePath.startsWith("audio/")) return `/public/${relativePath}`;
  return `/public/audio/${relativePath}`;
}

function audioMimeType(source) {
  const extension = source.split(/[?#]/, 1)[0].split(".").pop().toLowerCase();
  return ({
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    weba: "audio/webm",
    webm: "audio/webm",
  })[extension] || "audio/mp4";
}

async function loadParticipants() {
  const response = await fetch("/data/participants.json");
  if (!response.ok) throw new Error("参加者情報を読み込めませんでした。");
  return response.json();
}

async function loadAnalysis() {
  const response = await fetch("/data/analysis.json");
  if (!response.ok) throw new Error("分析データを読み込めませんでした。");
  return response.json();
}

function buildAnalysis(people, source = {}) {
  const records = people.map((person) => {
    const entry = source[person.id] || {};
    const transcript = typeof entry.transcript === "string" ? entry.transcript : null;
    const durationSeconds = Number.isFinite(Number(entry.durationSeconds)) && Number(entry.durationSeconds) > 0
      ? Number(entry.durationSeconds)
      : null;
    // 空白・句読点・記号を除外し、フィラー、数字、英字は残す。
    const characterCount = transcript === null
      ? null
      : Array.from(transcript.replace(/[\s\p{P}\p{S}]/gu, "")).length;
    const charactersPerMinute = characterCount === null || durationSeconds === null
      ? null
      : characterCount / durationSeconds * 60;
    return { ...person, transcript, durationSeconds, characterCount, charactersPerMinute };
  });

  const byDuration = [...records].sort((a, b) => {
    if (a.durationSeconds === null) return b.durationSeconds === null ? a.id.localeCompare(b.id) : 1;
    if (b.durationSeconds === null) return -1;
    return b.durationSeconds - a.durationSeconds || a.id.localeCompare(b.id);
  });
  const byRate = [...records].sort((a, b) => {
    if (a.charactersPerMinute === null) return b.charactersPerMinute === null ? a.id.localeCompare(b.id) : 1;
    if (b.charactersPerMinute === null) return -1;
    return b.charactersPerMinute - a.charactersPerMinute || a.id.localeCompare(b.id);
  });
  const durationRanks = new Map(byDuration.filter((person) => person.durationSeconds !== null).map((person, index) => [person.id, index + 1]));
  const rateRanks = new Map(byRate.filter((person) => person.charactersPerMinute !== null).map((person, index) => [person.id, index + 1]));
  return { records, byDuration, byRate, durationRanks, rateRanks };
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "未計測";
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return `${minutes}分${String(remainder).padStart(2, "0")}秒`;
}

function rankingRow(person, index, value) {
  const prefecture = person.prefecture || "出身地未設定";
  const rankLabel = value === "未計測" ? "—" : String(index + 1).padStart(2, "0");
  return `<li><a class="ranking-row" href="/person.html?id=${encodeURIComponent(person.id)}"><span class="ranking-position">${rankLabel}</span><span class="ranking-person"><strong>${escapeHTML(person.id)}</strong><small>${escapeHTML(prefecture)}</small></span><b class="ranking-value">${escapeHTML(value)}</b></a></li>`;
}

function renderRankingPage(people, source) {
  const analysis = buildAnalysis(people, source);
  const durationList = document.querySelector("#duration-ranking");
  const rateList = document.querySelector("#rate-ranking");
  if (!durationList || !rateList) return;
  durationList.innerHTML = analysis.byDuration.map((person, index) => rankingRow(
    person,
    analysis.durationRanks.has(person.id) ? analysis.durationRanks.get(person.id) - 1 : index,
    formatDuration(person.durationSeconds),
  )).join("");
  rateList.innerHTML = analysis.byRate.map((person, index) => rankingRow(
    person,
    analysis.rateRanks.has(person.id) ? analysis.rateRanks.get(person.id) - 1 : index,
    person.charactersPerMinute === null ? "未計測" : `${person.charactersPerMinute.toFixed(1)}文字／分`,
  )).join("");
  const count = document.querySelector("#ranking-count");
  if (count) count.textContent = `${people.length}人の音声を掲載中`;
}

function groupedPrefectures(people) {
  const groups = new Map();
  for (const person of people) {
    if (!person.prefecture || !person.audio) continue;
    if (!groups.has(person.prefecture)) groups.set(person.prefecture, []);
    groups.get(person.prefecture).push(person);
  }
  return groups;
}

async function renderPrefectureMap(groups) {
  const container = document.querySelector("#prefecture-map");
  if (!container) return [];
  try {
    const response = await fetch("/public/images/japan-prefectures.svg");
    if (!response.ok) throw new Error("都道府県地図を読み込めませんでした。");
    const source = await response.text();
    const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
    if (parsed.querySelector("parsererror")) throw new Error("都道府県地図の形式が正しくありません。");

    const svg = parsed.documentElement;
    const areas = [...svg.querySelectorAll("path[data-code][data-name]")];
    if (areas.length !== 47) throw new Error("地図データに47都道府県が揃っていません。");
    const orderedGroups = [];

    for (const area of areas) {
      const name = area.getAttribute("data-name");
      const members = groups.get(name) || [];
      area.classList.add("prefecture-area");

      if (members.length) {
        area.classList.add("prefecture-has-recording");
        orderedGroups.push({ name, people: members });
      } else {
        area.setAttribute("aria-hidden", "true");
      }
    }

    svg.setAttribute("class", "prefecture-map-svg");
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-label", "47都道府県の地図。ピンを選ぶとその地域の参加者一覧が開きます。");
    const cleanSvg = document.importNode(svg, true);
    container.replaceChildren(cleanSvg);
    const markerLayer = document.createElementNS(SVG_NS, "g");
    markerLayer.setAttribute("class", "map-pin-layer");
    cleanSvg.append(markerLayer);
    for (const area of cleanSvg.querySelectorAll("path[data-code][data-name].prefecture-has-recording")) {
      const name = area.getAttribute("data-name");
      const members = groups.get(name) || [];
      const bounds = area.getBBox();
      const x = bounds.x + bounds.width / 2;
      const tipY = bounds.y + bounds.height / 2;
      const pin = document.createElementNS(SVG_NS, "a");
      pin.setAttribute("class", "map-pin");
      pin.setAttribute("href", `/region.html?prefecture=${encodeURIComponent(name)}`);
      pin.setAttribute("aria-label", `${name}の参加者 ${members.length}人の一覧へ`);
      pin.setAttribute("transform", `translate(${x} ${tipY - 95})`);
      const title = document.createElementNS(SVG_NS, "title");
      title.textContent = `${name}・参加者${members.length}人`;
      const shape = document.createElementNS(SVG_NS, "path");
      shape.setAttribute("class", "map-pin-shape");
      shape.setAttribute("d", "M0 95C-20 69-58 33-58 0a58 58 0 1 1 116 0c0 33-38 69-58 95Z");
      const center = document.createElementNS(SVG_NS, "circle");
      center.setAttribute("class", "map-pin-center");
      center.setAttribute("cx", "0");
      center.setAttribute("cy", "0");
      center.setAttribute("r", "34");
      const glyph = document.createElementNS(SVG_NS, "text");
      glyph.setAttribute("class", "map-pin-glyph");
      glyph.setAttribute("x", "0");
      glyph.setAttribute("y", "22");
      glyph.setAttribute("text-anchor", "middle");
      glyph.textContent = "♪";
      pin.append(title, shape, center, glyph);
      markerLayer.append(pin);
    }
    return orderedGroups;
  } catch (error) {
    container.textContent = "都道府県地図を読み込めませんでした。右側の都道府県一覧をご利用ください。";
    container.setAttribute("role", "status");
    console.error(error);
    return [...groups].map(([name, members]) => ({ name, people: members }));
  }
}

async function renderHome(people) {
  const groupByPrefecture = groupedPrefectures(people);
  const groups = await renderPrefectureMap(groupByPrefecture);
  const list = document.querySelector("#region-list");
  const count = document.querySelector("#map-count");
  const message = document.querySelector("#map-message");
  if (!list) return;
  const recordedPeople = people.filter((person) => person.audio).length;
  count.textContent = `録音データ ${recordedPeople}人 ／ ${groups.length}都道府県`;
  message.textContent = groups.length
    ? "音声のある都道府県のピンを選ぶと、参加者一覧に移動します。"
    : "録音データが登録されると、地図にピンが表示されます。";
  list.innerHTML = groups.length
    ? groups.map((group) => `<a class="region-chip" href="/region.html?prefecture=${encodeURIComponent(group.name)}">${escapeHTML(group.name)}<span>${group.people.length}人　↗</span></a>`).join("")
    : '<p class="empty-regions">まだ録音データがありません。</p>';
}

function personCard(person) {
  const number = person.number || person.id || "—";
  const displayName = person.name || `参加者 ${number}`;
  const avatar = person.name ? person.name.slice(0, 1) : "♪";
  return `<a class="person-card" href="/person.html?id=${encodeURIComponent(person.id)}"><span class="card-index">参加者番号 / ${escapeHTML(number)}</span><span class="person-avatar" aria-hidden="true">${escapeHTML(avatar)}</span><span class="person-name">${escapeHTML(displayName)}</span><span class="person-meta">${escapeHTML(person.prefecture || person.region || "出身地未設定")} <span>↗</span></span>${person.description ? `<span class="person-description">${escapeHTML(person.description)}</span>` : ""}</a>`;
}

function renderRegion(people) {
  const title = document.querySelector("#region-title");
  if (!title) return;
  const params = new URLSearchParams(location.search);
  const name = params.get("prefecture") || params.get("name") || "";
  const isPrefecture = Boolean(params.get("prefecture")) || prefectures.some((item) => item.name === name);
  const members = people.filter((person) => person.audio && (isPrefecture
    ? person.prefecture === name
    : person.region === name));
  title.textContent = name || "地域";
  document.querySelector("#region-count").textContent = `${members.length}人の参加者`;
  document.querySelector("#region-people").innerHTML = members.length
    ? members.map(personCard).join("")
    : '<p class="empty-state">まだ録音データがありません。</p>';
}

function renderPerson(people, source = {}) {
  const id = new URLSearchParams(location.search).get("id");
  const person = people.find((entry) => String(entry.id) === id);
  const content = document.querySelector("#person-content");
  if (!content) return;
  if (!person) {
    content.innerHTML = '<div class="empty-state"><h1>参加者が見つかりません</h1><p>一覧から参加者を選んでください。</p><a class="text-link" href="/">トップページへ戻る ↗</a></div>';
    return;
  }
  const number = person.number || person.id || "—";
  const analysis = buildAnalysis(people, source);
  const measured = analysis.records.find((entry) => entry.id === person.id);
  const hasName = Boolean(person.name && person.name.trim());
  const displayName = hasName ? person.name.trim() : "参加者";
  const personLabel = hasName ? `${displayName}さん` : `参加者 ${number}`;
  const honorific = hasName ? "<small>さん</small>" : "";
  document.title = `${personLabel}｜声の地図帳`;
  const prefecture = person.prefecture || "未登録";
  const regionHref = person.prefecture
    ? `/region.html?prefecture=${encodeURIComponent(person.prefecture)}`
    : person.region ? `/region.html?name=${encodeURIComponent(person.region)}` : "/";
  const regionLabel = person.prefecture
    ? `${escapeHTML(person.prefecture)}ページへ戻る`
    : person.region ? `${escapeHTML(person.region)}ページへ戻る` : "トップページへ戻る";
  const audioSource = person.audio ? resolveAudioSource(person.audio) : "";
  const audioType = audioSource ? audioMimeType(audioSource) : "";
  const avatar = hasName ? person.name.trim().slice(0, 1) : "♪";
  const durationRank = analysis.durationRanks.get(person.id);
  const rateRank = analysis.rateRanks.get(person.id);
  const transcriptText = measured?.transcript === null || measured?.transcript === undefined
    ? "文字起こしは未登録です。"
    : escapeHTML(measured.transcript);
  content.innerHTML = `<div class="person-profile"><span class="person-avatar profile-avatar" aria-hidden="true">${escapeHTML(avatar)}</span><p class="eyebrow"><span>VOICE / ${escapeHTML(number)}</span>　参加者詳細</p><h1>${escapeHTML(displayName)}${honorific}</h1><p class="profile-region">参加者番号　${escapeHTML(number)}　／　出身都道府県　${escapeHTML(prefecture)}</p>${person.description ? `<p>${escapeHTML(person.description)}</p>` : ""}</div>
    <section class="detail-panel"><p class="eyebrow"><span>LISTEN</span>　音声</p><h2>音声を聴く</h2>${audioSource ? `<audio controls preload="metadata" aria-label="${escapeHTML(personLabel)}の音声"><source src="${escapeHTML(audioSource)}" type="${audioType}"></audio><p class="audio-error" id="audio-error" role="status" hidden></p>` : '<p class="empty-state compact">音声はまだ登録されていません。</p>'}</section>
    <section class="analysis-detail"><p class="eyebrow"><span>VOICE DATA</span>　音声データ</p><div class="analysis-grid"><article><span>録音時間</span><strong>${formatDuration(measured?.durationSeconds)}</strong></article><article><span>文字数</span><strong>${measured?.characterCount ?? "未計測"}${measured?.characterCount === null || measured?.characterCount === undefined ? "" : "字"}</strong></article><article><span>録音時間あたりの文字数</span><strong>${measured?.charactersPerMinute === null || measured?.charactersPerMinute === undefined ? "未計測" : `${measured.charactersPerMinute.toFixed(1)}文字／分`}</strong></article></div><div class="rank-position-grid"><p>おしゃべり時間ランキング <strong>${durationRank ? `${durationRank}位` : "未計測"}</strong></p><p>1分間の発話文字数ランキング <strong>${rateRank ? `${rateRank}位` : "未計測"}</strong></p></div></section>
    <section class="transcript-panel"><p class="eyebrow"><span>TRANSCRIPT</span>　文字起こし</p><h2>近況報告</h2><p class="transcript-copy">${transcriptText}</p></section><a class="button button-green page-back" href="${regionHref}">← ${regionLabel}</a>`;

  const player = content.querySelector("audio");
  player?.addEventListener("error", () => {
    const errorMessage = content.querySelector("#audio-error");
    if (!errorMessage) return;
    errorMessage.hidden = false;
    errorMessage.textContent = player.error?.code === 4
      ? "このブラウザーで再生できない音声形式か、音声ファイルの形式情報が不足しています。"
      : "音声ファイルを読み込めません。ファイルの場所と配信状態を確認してください。";
  });
}

function setupMenu() {
  const button = document.querySelector(".menu-toggle");
  const nav = document.querySelector(".primary-nav");
  button?.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") === "true";
    button.setAttribute("aria-expanded", String(!open));
    nav.classList.toggle("is-open", !open);
  });
  nav?.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
    button?.setAttribute("aria-expanded", "false");
    nav.classList.remove("is-open");
  }));
}

setupMenu();
try {
  const people = await loadParticipants();
  const page = document.body.dataset.page;
  let analysis = {};
  if (page === "person" || page === "ranking") {
    try {
      analysis = await loadAnalysis();
    } catch (error) {
      console.error(error);
    }
  }
  if (page === "home") await renderHome(people);
  if (page === "region") renderRegion(people);
  if (page === "person") renderPerson(people, analysis);
  if (page === "ranking") renderRankingPage(people, analysis);
} catch (error) {
  document.querySelectorAll("[data-load-error]").forEach((element) => {
    element.textContent = "情報を読み込めませんでした。ローカルサーバーの起動状態をご確認ください。";
  });
  console.error(error);
}
