(function () {
  function sanitizeHtml(raw) {
    return String(raw || "")
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, "")
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "")
      .replace(/data:image\/[^;"'\s)]+;base64,[A-Za-z0-9+/=]+/gi, "")
      .replace(/<input\b[^>]*type\s*=\s*["']?(?:password|hidden)["']?[^>]*>/gi, "");
  }

  function installXhrHook(win) {
    try {
      if (!win || win.__spHookInstalled) return;
      win.__spHookInstalled = true;
      win.__spInterceptedApi = win.__spInterceptedApi || [];
      var pushPayload = function (endpoint, text) {
        if (!text || text.length > 800000) return;
        var trimmed = text.trim();
        if (trimmed[0] !== "{" && trimmed[0] !== "[") return;
        try {
          JSON.parse(trimmed);
          win.__spInterceptedApi.push({
            endpoint: String(endpoint || ""),
            responseJson: trimmed
          });
          if (win.__spInterceptedApi.length > 20) win.__spInterceptedApi.shift();
        } catch (e) {}
      };
      if (win.fetch) {
        var origFetch = win.fetch;
        win.fetch = function () {
          var url = arguments[0] && arguments[0].url ? arguments[0].url : String(arguments[0] || "");
          return origFetch.apply(this, arguments).then(function (resp) {
            try {
              resp.clone().text().then(function (t) { pushPayload(url, t); });
            } catch (e) {}
            return resp;
          });
        };
      }
      var origOpen = win.XMLHttpRequest.prototype.open;
      var origSend = win.XMLHttpRequest.prototype.send;
      win.XMLHttpRequest.prototype.open = function (method, url) {
        this.__spUrl = url;
        return origOpen.apply(this, arguments);
      };
      win.XMLHttpRequest.prototype.send = function () {
        var xhr = this;
        xhr.addEventListener("load", function () {
          try {
            if (xhr.responseType === "" || xhr.responseType === "text") {
              pushPayload(xhr.__spUrl, xhr.responseText);
            }
          } catch (e) {}
        });
        return origSend.apply(this, arguments);
      };
    } catch (e) {}
  }

  installXhrHook(window);

  window.__scholarpulseCollectTimetable = function () {
    var snapshots = [];
    var queue = [{ doc: document, frameUrl: location.href, frameId: "main", depth: 0 }];
    var seen = [];

    while (queue.length > 0 && snapshots.length < 12) {
      var cur = queue.shift();
      if (seen.indexOf(cur.doc) !== -1) continue;
      seen.push(cur.doc);
      try {
        var root = cur.doc.body || cur.doc.documentElement;
        if (root) {
          var clone = root.cloneNode(true);
          Array.prototype.slice
            .call(
              clone.querySelectorAll(
                "script,style,svg,noscript,input[type='password'],input[type='hidden']"
              )
            )
            .forEach(function (n) {
              if (n && n.parentNode) n.parentNode.removeChild(n);
            });
          var html = sanitizeHtml(clone.innerHTML);
          if (html) {
            snapshots.push({
              frameUrl: cur.frameUrl,
              frameId: cur.frameId,
              html: html
            });
          }
        }
        if (cur.depth < 4) {
          Array.prototype.slice
            .call(cur.doc.querySelectorAll("iframe"))
            .forEach(function (f, idx) {
              try {
                if (f.contentDocument) {
                  queue.push({
                    doc: f.contentDocument,
                    frameUrl: f.src || cur.frameUrl,
                    frameId: f.id || f.name || "iframe-" + idx,
                    depth: cur.depth + 1
                  });
                }
              } catch (e) {}
            });
        }
      } catch (e) {}
    }

    var textParts = [];
    Array.prototype.slice.call(document.querySelectorAll("table")).forEach(function (tbl) {
      var t = (tbl.innerText || "").trim();
      if (t) textParts.push(t);
    });

    return JSON.stringify({
      url: location.href,
      title: document.title || "",
      systemType: "generic",
      clientParsedCourses: [],
      domSnapshots: snapshots,
      interceptedApiPayloads: (window.__spInterceptedApi || []).slice(0, 20),
      text: textParts.join("\n\n") || (document.body ? document.body.innerText || "" : "")
    });
  };
})();
