"use strict";
const $ = (id) => document.getElementById(id);
const key =
  new URLSearchParams(location.hash.slice(1)).get("key") ||
  sessionStorage.getItem("desk");
history.replaceState(null, "", "/");
if (key) sessionStorage.setItem("desk", key);
const lang = $("language"),
  intro = $("intro"),
  area = $("content"),
  feedback = $("feedback");
lang.value =
  sessionStorage.getItem("lang") ||
  (/^(ko)/i.test(navigator.language) ? "ko" : "en");
const t = (en, ko) => (lang.value === "ko" ? ko : en);
function el(tag, text = "", cls = "") {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function append(parent, ...kids) {
  parent.append(...kids);
  return parent;
}
function button(text, act, main = false) {
  const b = el("button", text, main ? "primary" : "");
  b.type = "button";
  b.onclick = async () => {
    if (lock) return;
    lock = b.disabled = true;
    feedback.textContent = "";
    try {
      await act();
    } catch {
      feedback.textContent = t(
        "Couldn’t complete that step. Check the current request before trying again.",
        "처리하지 못했어요. 현재 요청 상태를 확인한 후 다시 시도해 주세요.",
      );
    } finally {
      b.disabled = lock = false;
    }
  };
  return b;
}
function link(url, name, cls = "") {
  let a = el("a", name, cls);
  a.href = url;
  a.rel = "noreferrer noopener";
  if (url.startsWith("https:")) a.target = "_blank";
  return a;
}
const actions = (...kids) => append(el("div", "", "actions"), ...kids);
function preview(text, label = t("Review message", "전송 문구 보기")) {
  return append(el("details"), el("summary", label), el("pre", text));
}
function copy(text, label, main = false) {
  return button(
    label,
    async () => {
      try {
        await navigator.clipboard.writeText(text);
        feedback.textContent = t(
          "Copied. Paste it into the intended chat.",
          "복사했어요. 보낼 대화창에 붙여넣으세요.",
        );
      } catch {
        area.append(el("pre", text));
        feedback.textContent = t(
          "Select and copy the text above.",
          "위 문구를 선택해 복사하세요.",
        );
      }
    },
    main,
  );
}
function draft(text) {
  return link(
    "grokbot://app/v1/prompt?text=" + encodeURIComponent(text),
    t("Open in Grok Bot", "Grok Bot에서 열기"),
    "action primary",
  );
}
async function api(action = "state", body) {
  const res = await fetch("/admin/" + action, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  if (!res.ok) throw Error();
  return res.json();
}
let lock = false,
  last = "",
  route = "threads",
  mode = "local",
  values = {
    threads: "@nasa",
    social: "@nasa",
    repository: "modelcontextprotocol/python-sdk",
    reference: "Model Context Protocol",
  };
function header(title, sub) {
  intro.replaceChildren(el("h1", title), el("p", sub));
}
const names = () => ({
  threads: t("Muse · Threads post", "Muse · Threads 게시물"),
  social: t("Muse · Instagram post", "Muse · Instagram 게시물"),
  repository: t("DeepWiki · Repository guide", "DeepWiki · 저장소 가이드"),
  reference: t("Other bot · Public source", "다른 봇 · 공개 자료"),
});
function startScreen() {
  header(
    t("Ask another bot", "다른 봇에 물어보기"),
    t(
      "Choose a public lookup. Use your existing chats, or read repository documentation directly from DeepWiki.",
      "공개 자료를 조회할 봇과 주제를 선택하세요. 쓰던 대화창을 그대로 쓰거나 DeepWiki에서 저장소 문서를 바로 확인할 수 있어요.",
    ),
  );
  const choice = el("select"),
    input = el("input"),
    label = el("label");
  for (const [id, name] of Object.entries(names())) {
    const o = el("option", name);
    o.value = id;
    choice.append(o);
  }
  choice.value = route;
  input.autocomplete = "off";
  input.spellcheck = false;
  function field() {
    label.textContent = {
      threads: t("Public Threads handle", "공개 Threads 계정"),
      social: t("Public Instagram handle", "공개 Instagram 계정"),
      repository: t("Public GitHub repository", "공개 GitHub 저장소"),
      reference: t("Public topic", "공개 주제"),
    }[route];
    label.append(input);
    input.value = values[route];
    input.maxLength = ["threads", "social"].includes(route)
      ? 31
      : route === "repository"
        ? 140
        : 100;
  }
  choice.onchange = () => {
    route = choice.value;
    startScreenFresh();
  };
  input.oninput = () => (values[route] = input.value);
  field();
  const go = button(
    "",
    async () => {
      const subject = input.value.trim();
      if (!subject) {
        input.focus();
        return;
      }
      try {
        await api("start", { mode, domain: route, subject });
      } catch {
        feedback.textContent =
          t("Check the format. Use ", "입력 형식을 확인하세요. 예시 ") +
          {
            threads: "@nasa",
            social: "@nasa",
            repository: "modelcontextprotocol/python-sdk",
            reference: "Solar eclipse",
          }[route];
        input.focus();
        return;
      }
      await refresh();
    },
    true,
  );
  function update() {
    go.textContent =
      mode === "link"
        ? t("Create one-time link", "일회용 연결 만들기")
        : route === "repository"
          ? t("Read documentation", "문서 조회하기")
          : t("Prepare message", "보낼 문구 만들기");
  }
  function option(value, title, body) {
    const r = el("input");
    r.type = "radio";
    r.name = "mode";
    r.value = value;
    r.checked = value === mode;
    r.onchange = () => {
      mode = value;
      update();
    };
    return append(
      el("label", "", "choice"),
      r,
      append(el("span", title), el("small", body)),
    );
  }
  update();
  area.append(
    append(
      el("div", "", "row"),
      append(el("label", t("Service and task", "서비스와 작업")), choice),
      label,
    ),
    option(
      "local",
      t("Start here", "이 화면에서 시작"),
      route === "repository"
        ? t(
            "Send only the repository name to Cognition’s public DeepWiki service. No account required.",
            "Cognition의 공개 DeepWiki에 저장소 이름만 보냅니다. 로그인이 필요 없어요.",
          )
        : t(
            "Copy a request to a signed-in chat and bring back its reply. No public link.",
            "로그인한 봇에 요청을 복사하고 답변을 가져옵니다. 외부 연결 주소를 만들지 않아요.",
          ),
    ),
    option(
      "link",
      t("Start from Grok Bot or another bot", "Grok Bot 또는 다른 봇에서 시작"),
      t(
        "Open a 15-minute link through Pinggy. Pinggy sees public data and the temporary key. The link may reveal your IP. Use public data only. Each bot needs outbound HTTPS. You send the prepared messages in your chats.",
        "Pinggy를 통해 15분간 연결합니다. 중계 서비스에 요청, 응답, 임시 키가 보이고 링크에 IP 주소가 표시될 수 있어요. 공개 정보만 입력하세요. HTTPS 호출이 가능한 봇에서 준비된 메시지를 직접 전송합니다.",
      ),
    ),
    actions(go),
  );
}
function startScreenFresh() {
  area.replaceChildren();
  feedback.textContent = "";
  startScreen();
}
function render(row) {
  document.documentElement.lang = lang.value;
  $("privacy").textContent = t(
    "Personal session on this device. Closing the tab leaves the bridge running.",
    "이 기기의 개인 세션입니다. 탭을 닫아도 중계기는 계속 실행됩니다.",
  );
  area.replaceChildren();
  feedback.textContent = "";
  const {
    phase,
    id,
    domain,
    subject,
    answer,
    prompt,
    home_prompt,
    draft: reply,
  } = row;
  if (phase === "idle") return startScreen();
  if (phase === "closing")
    return header(t("Closing connection…", "연결 종료 중…"), "");
  const local = row.mode === "local",
    done = phase === "completed";
  const reset = button(
    done ? t("Finish", "마치기") : t("Stop", "연결 종료"),
    async () => {
      await api("stop", { id });
      await refresh();
    },
  );
  area.append(
    append(
      el("div", "", "strip"),
      el("span", [names()[domain], subject].filter(Boolean).join("   /   ")),
      reset,
    ),
  );
  if (phase === "opening")
    return header(
      t("Preparing your request…", "요청 준비 중…"),
      local
        ? ""
        : t(
            "Checking the temporary connection.",
            "임시 연결을 확인하고 있어요.",
          ),
    );
  if (["expired", "offline", "unavailable"].includes(phase)) {
    header(
      phase === "expired"
        ? t("This request has expired", "요청이 만료됐어요")
        : phase === "unavailable"
          ? t("No guide returned", "문서를 가져오지 못했어요")
          : t("Link unavailable", "연결할 수 없어요"),
      phase === "unavailable"
        ? t(
            "Check that the repository is public and indexed on DeepWiki.",
            "공개 저장소인지, DeepWiki에 등록된 저장소인지 확인하세요.",
          )
        : t(
            "Check both chats before starting a new request. You can also start here without a link.",
            "새로 요청하기 전에 두 채팅을 확인하세요. 외부 연결 없이 이 화면에서 시작할 수도 있어요.",
          ),
    );
    reset.textContent = t("Return", "처음으로");
    return;
  }
  if (phase === "ready") {
    header(
      t("Send the request in your main chat", "주로 쓰는 봇에서 시작하세요"),
      t(
        "Grok Bot opens a draft in your primary chat. Check the recipient before sending. To use a different chat, copy the message instead.",
        "Grok Bot을 열면 메인 봇에 보낼 문구가 입력됩니다. 보낼 대화를 확인하고 전송하세요. 다른 봇을 쓰려면 문구를 복사하세요.",
      ),
    );
    area.append(
      el(
        "p",
        t(
          "Leave this window open. If the bot cannot make HTTPS requests, stop here and use local mode.",
          "이 창을 열어 두세요. 봇에서 외부 HTTPS 요청을 할 수 없다면 연결을 종료하고 이 화면에서 다시 시작하세요.",
        ),
      ),
      actions(
        draft(home_prompt),
        copy(home_prompt, t("Copy request", "요청 복사")),
      ),
      preview(home_prompt),
    );
    return;
  }
  if (done) {
    let missing = /^unavailable\b/i.test(answer.trim());
    header(
      missing
        ? t("Source unavailable", "원본을 조회할 수 없어요")
        : row.sent
          ? t("Your bot confirmed receipt", "봇이 수신을 확인했어요")
          : local
            ? t("Your result", "조회 결과")
            : t("Answer ready", "답변이 준비됐어요"),
      missing && domain === "social"
        ? t(
            "Instagram needs a connected account. You can try public Threads search with Muse separately.",
            "Instagram 계정 연결이 필요할 수 있어요. Muse의 Threads 공개 검색도 별도로 시도할 수 있습니다.",
          )
        : local
          ? t(
              "You can now share this public result with your main chat.",
              "공개 결과를 주로 쓰는 봇에 공유할 수 있어요.",
            )
          : row.sent
            ? t(
                "Check the answer in the original conversation. Finish to close the link.",
                "원래 대화창에서 답변을 확인하세요. 마치기를 누르면 연결이 종료됩니다.",
              )
            : row.fetched
              ? t(
                  "The answer was fetched. Waiting for confirmation.",
                  "답변을 가져갔어요. 수신 확인을 기다리는 중입니다.",
                )
              : t(
                  "Waiting for your bot. If it stopped checking, copy the answer to your chat.",
                  "봇이 가져가기를 기다리는 중입니다. 대기가 끝났다면 답변을 복사해 붙여넣으세요.",
                ),
    );
    area.append(
      el("pre", answer),
      actions(copy(answer, t("Copy answer", "답변 복사"))),
    );
    return;
  }
  if (domain === "repository")
    return header(
      t("Reading the repository guide…", "저장소 문서 조회 중…"),
      t(
        "DeepWiki is looking up public documentation topics.",
        "DeepWiki에서 공개 문서의 목차를 조회하고 있어요.",
      ),
    );
  const muse = domain !== "reference",
    target = muse ? "Muse" : t("the other bot", "다른 봇");
  if (phase === "review") {
    header(
      t("Check the reply", "답변을 확인하세요"),
      t(
        "Compare this draft with the original chat. A link cannot verify the sender. Remove private information before releasing it to your main bot.",
        "원래 대화와 초안을 대조하세요. 링크만으로는 발신자를 인증할 수 없어요. 개인 정보가 있다면 지운 뒤 주로 쓰는 봇에 보내세요.",
      ),
    );
  } else {
    const working = phase === "working";
    header(
      working
        ? t("Request picked up", "요청을 가져갔어요")
        : t("Send a message to " + target, target + "에 요청을 보내세요"),
      working
        ? t(
            "If asked, review the exact reply destination and allow once. Leave this window open.",
            "회신 승인을 요청하면 전송 주소를 확인하고 한 번만 허용하세요. 이 창을 열어 두세요.",
          )
        : local
          ? t(
              "Paste the prepared message in a signed-in chat, then paste its reply here.",
              "로그인한 봇에 요청을 붙여넣으세요. 답변을 복사해서 아래에 넣으면 됩니다.",
            )
          : t(
              "Copy this message into a separate chat. Approve only the one reply if prompted. This page updates automatically.",
              "다른 봇의 별도 대화창에 문구를 복사해 보내세요. 회신 승인은 한 번만 허용하세요. 이 화면은 자동으로 업데이트됩니다.",
            ),
    );
    if (domain === "social")
      area.append(
        el(
          "p",
          t(
            "Requires Instagram connected to Muse.",
            "Muse에 Instagram 계정이 연결되어 있어야 해요.",
          ),
        ),
      );
    if (!working)
      area.append(
        actions(
          copy(prompt, t("Copy message", "보낼 문구 복사"), true),
          ...(muse
            ? [link("https://muse.ai/", t("Open Muse ↗", "Muse 열기 ↗"))]
            : []),
        ),
      );
    area.append(preview(prompt));
  }
  const input = el("textarea");
  input.maxLength = 8500;
  input.value = reply || "";
  input.dataset.job = id;
  const release = button(
    local
      ? t("Save for this session", "이 세션에서 확인")
      : t("Approve and return", "승인하고 전달"),
    async () => {
      if (!input.value.trim()) {
        input.focus();
        return;
      }
      await api("release", { id, answer: input.value.trim() });
      await refresh();
    },
    true,
  );
  const pane = append(
    el("div"),
    append(el("label", t("Public reply", "공개 답변")), input),
    actions(release),
  );
  if (local || reply) area.append(pane);
  else
    area.append(
      append(
        el("details"),
        el("summary", t("Enter a reply manually", "답변 직접 입력")),
        pane,
      ),
    );
}
let seq = 0;
async function refresh() {
  const n = ++seq;
  try {
    const r = await api();
    if (n !== seq) return;
    $("clock").textContent =
      r.seconds != null
        ? Math.floor(r.seconds / 60) +
          ":" +
          String(r.seconds % 60).padStart(2, "0")
        : "";
    const stamp = [r.id, r.phase, r.sent, r.fetched, lang.value].join("/");
    if (stamp !== last) {
      const old = area.querySelector("textarea");
      const saved = old?.dataset.job === r.id ? old?.value : "";
      render(r);
      last = stamp;
      const next = area.querySelector("textarea");
      if (saved && next && saved !== next.value) {
        if (next.value)
          area.append(
            preview(saved, t("Your unsent text", "입력 중이던 문구")),
          );
        else next.value = saved;
      }
    }
  } catch {
    if (n === seq) {
      last = "";
      area.replaceChildren();
      $("clock").textContent = "";
      header(
        t(
          "Connection unavailable",
          "연결 상태를 확인해 주세요",
        ),
        t(
          "Use the original private link or restart the local bridge.",
          "처음 열었던 개인 링크를 사용하거나 로컬 중계기를 다시 시작하세요.",
        ),
      );
    }
  }
}
lang.onchange = () => {
  sessionStorage.setItem("lang", lang.value);
  refresh();
};
async function poll() {
  await refresh();
  setTimeout(poll, 1250);
}
poll();
