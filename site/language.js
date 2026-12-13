// The Chinese page is the front door. A visitor who has chosen English here before is taken to it, and one who has
// chosen nothing gets the language the app itself would pick: Chinese of any kind stays, everything else is English.
const chosen = localStorage.getItem("language");
if (chosen ? chosen === "en" : !/^zh/i.test(navigator.language)) location.replace("en/index.html");
