# Secret Santa (Multi-class, Node + PostgreSQL)

Node/Express server + PostgreSQL (Neon). A class representative creates a class, gets a class-specific link, and shares it with students.

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Set `.env`:
   ```env
   DATABASE_URL=postgresql://...
   PORT=3000
   ```
3. Start:
   ```bash
   npm start
   ```
   Tables are created automatically on startup.

## Flow
1. **Class rep** opens the home page (`/`) and creates a class (class name + admin password).
2. The app creates a **class-specific student link** (`/class.html?class=...`) and an **organiser link** (`/admin.html?class=...`).
3. **Students** open the class link, register with their name + a 4–6 digit PIN, and later log in to see their assigned friend.
4. **Class rep** opens the organiser panel, reviews registered names, removes any unknown/fake name, then clicks **Make draw**.

## Notes
- No preloaded class list: students self-register by name. The class rep can review and delete unknown names from the organiser panel.
- Registration closes for a class once the draw is made (draw mode).
- `.env` contains DB credentials — keep it private.
- This folder is the SQL/Node version; the earlier project was not modified.
