# port-web

Personal portfolio of Jacob Kyei Baffour Gyamfi, with a blog wall. Live at https://jkbg-port.up.railway.app.

## Run it

Needs Node 22. There are no packages to install.

```bash
ADMIN_PASSWORD="choose a long password" npm start
```

Open http://localhost:3000 for the site and http://localhost:3000/admin to publish posts and approve visitor messages. `npm test` runs the tests.

## Settings

- `ADMIN_PASSWORD`: at least 12 characters. The admin page is off without it.
- On Railway, attach a volume to the service. The blog database (`blog.db`) is stored there; without a volume, posts and messages are lost on every deploy.

The blog section hides itself where there is no server, such as GitHub Pages.
