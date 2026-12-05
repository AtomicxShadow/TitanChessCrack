(() => {
    "use strict";

    document.getElementById("openAnalysisLab").addEventListener("click", function () {
        chrome.tabs.create({ url: chrome.runtime.getURL("analysis/index.html") });
    });
})();