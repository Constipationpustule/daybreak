const { data, t } = I18N.begin("cantReach");
const url = /^https?:\/\//.test(data.url || "") ? data.url : "";
let host = "";
try {
  host = new URL(url).host;
} catch {}
const d = String(data.desc || "");
const why = t(
  /NAME_NOT_RESOLVED/.test(d)
    ? "errNotFound"
    : /INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE/.test(d)
    ? "errOffline"
    : /CONNECTION_REFUSED/.test(d)
    ? "errRefused"
    : /TIMED_OUT/.test(d)
    ? "errTimeout"
    : /CERT|SSL/.test(d)
    ? "errCert"
    : "errOther",
);
const p = document.getElementById("why");
const b = document.createElement("b");
b.textContent = host || t("thePage");
p.append(b, why);
document.getElementById("code").textContent = d.replace(/^ERR_/, "").replaceAll("_", " ");
document.getElementById("again").addEventListener("click", () => {
  if (url) location.replace(url);
});
if (!url) document.getElementById("again").hidden = true;
