const fs     = require('fs');
const path   = require('path');
const notify = require("./webhook");
const config = require("./config");
const playwright = require('playwright');

const cutoff = new Date('2025-08-07T00:00:00Z');

const saveHistory = (date) => {
    const now = new Date().toISOString();
    const data = `${now} - Najblizszy termin: ${date} \n`
    const filename = path.join(__dirname, 'history.txt');
    fs.appendFileSync(filename, JSON.stringify(data, null, 2) + '\n', 'utf8');
};

const getformattedDate = (dt) => {
    const D = String(dt.getDate()).padStart(2,'0');
    const M = String(dt.getMonth()+1).padStart(2,'0');
    const Y = dt.getFullYear();
    const h = String(dt.getHours()).padStart(2,'0');
    const m = String(dt.getMinutes()).padStart(2,'0');
    return `${D}.${M}.${Y} ${h}:${m}`;
}


const regenerateBearerToken = async () => {
    const browser = await playwright.firefox.launch({ headless: true });
    const context = await browser.newContext(); // <- najpierw context
    const page    = await context.newPage();    // <- page z contextu

    const tokenPromise = new Promise(resolve => {
        page.on('request', request => {
            const hdr = request.headers();
            if (hdr.authorization ) {
                resolve(hdr.authorization);
            }
        });
    });

    await page.goto('https://info-car.pl/oauth2/login');
    await page.type('.login-input',    config.account.login);
    await page.type('.password-input', config.account.password);
    await page.click('#register-button');
    await page.waitForSelector('.ghost-btn', { visible: true });
    await page.goto('https://info-car.pl/new/prawo-jazdy/sprawdz-wolny-termin');

    const token = await tokenPromise;

    const cookies = await context.cookies();
    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

    await browser.close();
    return { token, cookies: cookieHeader };
};

const formatter = async (data) => {
    const allDates = data.schedule.scheduledDays
        .flatMap(day => day.scheduledHours)
        .flatMap(exam => exam.practiceExams.map(pe => new Date(pe.date)));

    if (allDates.length === 0) return;

    const next15 = allDates
        .sort((a, b) => a - b)
        .slice(0, 15);
    console.log(next15);

    const beforeCutoff = allDates.filter(dt => dt < cutoff).sort((a,b) => a-b);
    if (beforeCutoff.length > 0) {
        const lines = beforeCutoff.slice(0,15).map(dt => {
            return getformattedDate(dt);
        });
        const msg = `Wolne egzaminy przed ${cutoff.toISOString()}:\n${lines.join('\n')}`;
        await notify[config.notifyVia](msg);
    } else {
        allDates.sort((a,b) => a-b);
        const nextDt = getformattedDate(allDates[0]);
        saveHistory(nextDt)
    }
}

const getData = async () => {
    const { token, cookies } = await regenerateBearerToken();

    const data = await fetch("https://info-car.pl/api/word/word-centers/exam-schedule", {
        method: 'PUT',
        headers: {
            'Authorization': token,
            'Content-Type': 'application/json',
            'Cookie': cookies
        },
        body: JSON.stringify({
            "category": config.category,
            "endDate": config.dates.endDate,
            "startDate": config.dates.startDate
        })
    })

    const text = await data.text()
    const json = await JSON.parse(text)
    const exam = formatter(json)
}

getData()
setInterval(() => {
    getData()
}, 1 * 60 * 1000)