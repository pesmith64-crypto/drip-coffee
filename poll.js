(function () {
  var form = document.getElementById("poll-form");
  var thanks = document.getElementById("thanks");
  var submitBtn = document.getElementById("submit-btn");
  var choiceList = document.getElementById("choice-list");
  var somethingElse = document.getElementById("something-else");
  var limitNote = document.getElementById("limit-note");
  var sending = false;
  var STORAGE = "drip-poll-submitted";

  if (!form || !thanks) return;

  function checkedChoices() {
    return Array.prototype.slice.call(document.querySelectorAll('input[name="choices"]:checked'));
  }

  function syncFull() {
    choiceList.classList.toggle("is-full", checkedChoices().length >= 2);
  }

  function showLimit() {
    limitNote.hidden = false;
  }

  function hideLimit() {
    limitNote.hidden = true;
  }

  function clearErrors() {
    ["q1-error", "q2-error", "submit-error"].forEach(function (id) {
      var node = document.getElementById(id);
      if (!node) return;
      node.hidden = true;
      node.textContent = "";
    });
    document.getElementById("q1").removeAttribute("aria-invalid");
    document.getElementById("q2").removeAttribute("aria-invalid");
  }

  function showError(which, message) {
    var node = document.getElementById(which + "-error");
    if (!node) return;
    node.hidden = false;
    node.textContent = message;
    var field = document.getElementById(which);
    if (field && field.tagName === "FIELDSET") field.setAttribute("aria-invalid", "true");
    var target = field || node;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function showThanks() {
    document.documentElement.classList.add("already-sent");
    form.hidden = true;
    thanks.hidden = false;
    window.scrollTo(0, 0);
    var heading = thanks.querySelector("h1");
    if (heading) heading.focus();
  }

  Array.prototype.forEach.call(document.querySelectorAll('input[name="choices"]'), function (input) {
    input.addEventListener("click", function () {
      var checked = checkedChoices();
      if (input.checked && checked.length > 2) {
        input.checked = false;
        showLimit();
      } else {
        hideLimit();
      }
      syncFull();
      if (input.value === "something else" && input.checked && somethingElse) {
        setTimeout(function () { somethingElse.focus(); }, 0);
      }
    });
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (sending) return;
    clearErrors();

    var choices = checkedChoices().map(function (input) { return input.value; });
    var locationInput = document.querySelector('input[name="location"]:checked');
    var location = locationInput ? locationInput.value : "";
    var elseText = somethingElse ? somethingElse.value : "";
    var oneThing = document.getElementById("one-thing").value;
    var honeypot = document.getElementById("drip_hp").value;

    if (choices.length < 1 || choices.length > 2) {
      showError("q1", "pick 1 or 2.");
      return;
    }
    if (choices.indexOf("something else") !== -1 && elseText.trim() === "") {
      showError("q1", "tell us a bit about something else.");
      if (somethingElse) somethingElse.focus();
      return;
    }
    if (!location) {
      showError("q2", "choose the drip you go to most.");
      return;
    }

    sending = true;
    submitBtn.disabled = true;
    submitBtn.textContent = "sending…";
    form.setAttribute("aria-busy", "true");

    fetch("/api/poll", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json"
      },
      body: JSON.stringify({
        choices: choices,
        somethingElse: elseText,
        location: location,
        oneThing: oneThing,
        drip_hp: honeypot
      })
    })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = {};
          try { data = JSON.parse(text); } catch (e) {}
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          throw new Error((result.data && result.data.error) || "that didn't send. try again.");
        }
        try { localStorage.setItem(STORAGE, "1"); } catch (e) {}
        showThanks();
      })
      .catch(function (err) {
        sending = false;
        submitBtn.disabled = false;
        submitBtn.textContent = "submit";
        form.removeAttribute("aria-busy");
        showError("submit", (err && err.message) || "that didn't send. try again.");
      });
  });

  if (document.documentElement.classList.contains("already-sent")) {
    form.hidden = true;
    thanks.hidden = false;
  }
})();
