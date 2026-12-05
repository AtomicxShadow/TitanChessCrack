(() => {
    "use strict";

    const ELO_LABELS = {
        "1000": "BRONZE", "1200": "BRONZE+", "1300": "SILVER",
        "1400": "SILVER+", "1500": "SILVER++", "1600": "GOLD",
        "1700": "GOLD+", "1800": "GOLD++", "1900": "EXPERT",
        "2000": "MASTER", "2200": "IM", "2500": "GM",
        "2800": "SUPER GM", "3000": "STOCKFISH"
    };

    chrome.storage.local.get(["elo"], function (result) {
        if (chrome.runtime && chrome.runtime.lastError) return;
        const eloEl = document.getElementById("currentElo");
        if (eloEl && result && result.elo) {
            const value = String(result.elo);
            const label = ELO_LABELS[value] || "CUSTOM";
            eloEl.textContent = value + " (" + label + ")";
        }
    });

    document.getElementById("openAnalysisLab").addEventListener("click", function () {
        chrome.tabs.create({ url: chrome.runtime.getURL("analysis/index.html") });
    });
})();