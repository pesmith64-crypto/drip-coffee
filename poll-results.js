(function () {
  var STORAGE = "drip-poll-results-key";
  var gate = document.getElementById("gate");
  var board = document.getElementById("board");
  var gateForm = document.getElementById("gate-form");
  var keyInput = document.getElementById("results-key");
  var gateError = document.getElementById("gate-error");
  var loading = document.getElementById("loading");
  var resultsKey = "";

  function storageGet() {
    try { return sessionStorage.getItem(STORAGE) || ""; } catch (e) { return ""; }
  }

  function storageSet(value) {
    try {
      if (value) sessionStorage.setItem(STORAGE, value);
      else sessionStorage.removeItem(STORAGE);
    } catch (e) {}
  }

  function showGate(message) {
    gate.hidden = false;
    board.hidden = true;
    loading.hidden = true;
    if (message) {
      gateError.hidden = false;
      gateError.textContent = message;
    } else {
      gateError.hidden = true;
      gateError.textContent = "";
    }
  }

  function showLoading() {
    gate.hidden = true;
    board.hidden = true;
    loading.hidden = false;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function formatWhen(iso) {
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    var formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(date);
    return formatted.toLowerCase() + " ct";
  }

  function render(data) {
    var total = data.total || 0;
    document.getElementById("total").textContent = total === 1 ? "1 response" : total + " responses";

    var choiceList = document.getElementById("choice-list");
    clear(choiceList);
    (data.choices || []).forEach(function (row) {
      var card = el("article", "bar-row");
      var top = el("div", "bar-top");
      top.appendChild(el("span", "bar-label", row.label));
      top.appendChild(el("span", "bar-count", String(row.count || 0)));
      var track = el("div", "bar-track");
      var fill = el("div", "bar-fill");
      var pct = total === 0 ? 0 : (row.count / total) * 100;
      fill.style.width = (row.count ? Math.max(pct, 3) : 0) + "%";
      track.appendChild(fill);
      var split = el("div", "bar-split");
      var byLocation = row.byLocation || {};
      ["Lake Norden", "Brookings", "Watertown"].forEach(function (shop) {
        split.appendChild(el("span", "", shop + " " + (byLocation[shop] || 0)));
      });
      card.appendChild(top);
      card.appendChild(track);
      card.appendChild(split);
      choiceList.appendChild(card);
    });

    var shopList = document.getElementById("shop-list");
    clear(shopList);
    (data.locations || []).forEach(function (shop) {
      var card = el("article", "shop");
      card.appendChild(el("strong", "", String(shop.count || 0)));
      card.appendChild(el("span", "", shop.label));
      shopList.appendChild(card);
    });

    var notes = document.getElementById("write-ins");
    clear(notes);
    var writeIns = data.writeIns || [];
    if (!writeIns.length) {
      notes.appendChild(el("p", "empty-copy", "no notes yet."));
    }
    writeIns.forEach(function (note) {
      var card = el("article", "note-card");
      var meta = [note.location, formatWhen(note.createdAt)].filter(Boolean).join(" · ");
      card.appendChild(el("p", "note-meta", meta || "note"));
      if (note.somethingElse) {
        card.appendChild(el("p", "note-kicker", "something else"));
        card.appendChild(el("p", "note-body", note.somethingElse));
      }
      if (note.oneThing) {
        card.appendChild(el("p", "note-kicker", "one thing they'd change"));
        card.appendChild(el("p", "note-body", note.oneThing));
      }
      notes.appendChild(card);
    });

    loading.hidden = true;
    gate.hidden = true;
    board.hidden = false;
  }

  function load(key) {
    resultsKey = key;
    showLoading();
    return fetch("/api/poll/results", {
      headers: {
        accept: "application/json",
        authorization: "Bearer " + key
      }
    })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = {};
          try { data = JSON.parse(text); } catch (e) {}
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          resultsKey = "";
          storageSet("");
          var message = (result.data && result.data.error) || "that key doesn't open this page.";
          if (result.status === 503) {
            message = "the results key isn't set on the server yet. add POLL_RESULTS_KEY in netlify, then reload.";
          }
          showGate(message);
          return;
        }
        storageSet(key);
        render(result.data);
      })
      .catch(function () {
        showGate("couldn't load results. try again.");
      });
  }

  gateForm.addEventListener("submit", function (event) {
    event.preventDefault();
    var key = keyInput.value.trim();
    if (!key) {
      gateError.hidden = false;
      gateError.textContent = "enter the results key.";
      return;
    }
    load(key);
  });

  document.getElementById("toggle-key").addEventListener("click", function () {
    var show = keyInput.type === "password";
    keyInput.type = show ? "text" : "password";
    this.textContent = show ? "hide" : "show";
  });

  document.getElementById("refresh").addEventListener("click", function () {
    if (resultsKey) load(resultsKey);
  });

  document.getElementById("lock").addEventListener("click", function () {
    resultsKey = "";
    storageSet("");
    keyInput.value = "";
    var url = new URL(window.location.href);
    url.searchParams.delete("key");
    history.replaceState({}, "", url.pathname + url.search);
    showGate();
  });

  document.getElementById("download").addEventListener("click", function () {
    if (!resultsKey) return;
    var button = this;
    button.disabled = true;
    fetch("/api/poll/results?format=csv", {
      headers: { authorization: "Bearer " + resultsKey }
    })
      .then(function (res) {
        if (!res.ok) throw new Error("download failed");
        return res.blob();
      })
      .then(function (blob) {
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        link.download = "drip-poll-responses.csv";
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      })
      .catch(function () {
        var error = document.getElementById("board-error");
        error.hidden = false;
        error.textContent = "the csv didn't download. try again.";
      })
      .then(function () {
        button.disabled = false;
      });
  });

  var params = new URLSearchParams(window.location.search);
  var initial = (params.get("key") || "").trim() || storageGet();
  if (initial) load(initial);
})();
