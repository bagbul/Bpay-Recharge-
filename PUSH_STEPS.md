# Push to GitHub — bagbul / Bpay-Recharge-

Repo URL: https://github.com/bagbul/Bpay-Recharge-

## Option A — GitHub website (easiest, no computer needed)

1. Go to github.com/bagbul and tap New repository (or + > New repository).
2. Repository name: `Bpay-Recharge-`
3. Description: `B Pay — recharge and bill-payment app (Cloudflare Worker + D1)`
4. Choose Public.
5. Do NOT tick "Add a README file" / .gitignore / license — this zip
   already has README.md, LICENSE and .gitignore.
6. Create repository.
7. On the empty repo page tap "uploading an existing file".
8. Upload the unzipped files from this folder (all files and folders),
   then Commit changes.

## Option B — git on a computer

```
git init
git add .
git commit -m "B Pay v24 — open source"
git branch -M main
git remote add origin https://github.com/bagbul/Bpay-Recharge-.git
git push -u origin main
```

## After pushing

- Check that LICENSE, .gitignore and OPEN_SOURCE_SETUP.md are visible.
- Do NOT enable GitHub Pages for the full app — it will not work
  (see OPEN_SOURCE_SETUP.md). The live app stays on
  https://bpay.sites.tab.bot/
