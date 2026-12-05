import app from '../server/app.js';

const port = Number(process.env.API_PORT ?? 3001);
app.listen(port, () => console.log(`polygon-netwatch API on http://localhost:${port}`));
