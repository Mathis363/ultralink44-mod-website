# Mod files

Put the files you want to make downloadable here (`.zip`, `.dll`, `.jar`, `.pak`, `.apk`…).

Then, in `data/mods.json`, set the file name:

```json
"file": { "name": "my-mod-1.0.0.zip", "size": 1234567, "url": "my-mod-1.0.0.zip" }
```

`url` can be:

- a file name → looked up in this `mods/` folder;
- a relative path (`mods/my-mod.zip`);
- a full URL (`https://…`).

> GitHub caps files at 100 MB. Beyond that, use GitHub *releases* or the bot storage. The site itself accepts uploads up to 800 MB, including `.apk`.
