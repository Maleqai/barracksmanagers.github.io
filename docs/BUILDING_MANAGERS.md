# Building manager guide

Each building on the site runs on its own. Its manager keeps a Google
Sheet (the **building workbook**) and two Google Forms, and the site reads
them every hour. Managers never need a GitHub account; the site owner
keeps the repository and adds new buildings.

Your building's pages:

- Residents: `https://maleqai.github.io/barracksmanagers.github.io/?b=<building>`
  (the site remembers the building on each phone after the first visit)
- You: `.../modules/manage/?b=<building>`. Bookmark it. It shows whether
  your last workbook changes were brought in, which rooms are out of
  service, and the links to give residents.

## For a new building manager: setting up

1. **Get the template.** Download
   [building-workbook-template.xlsx](building-workbook-template.xlsx)
   (or ask the site owner for a copy of an existing building's
   workbook). In Google Drive: **New > File upload**, then open it with
   Google Sheets and **File > Save as Google Sheets**. You own this sheet.
2. **Share it with the site owner as an Editor.** This is required: if
   you PCS or leave before handing over, the site owner can still fix the
   building or pass it to the next manager.
3. **Fill in the tabs** (the *How to use* tab says the same):
   - **Settings**: time zone, the Monday the cleaning rotation starts,
     grounds (beautification) dates and size, and your two Form links.
   - **Rooms**: every room number and its floor (`Floor 1`, `Floor 2`...).
   - **Room status**: one row per vacant or under-renovation room. Status
     is `vacant` or `renovation`; leave **Until** blank if there's no end
     date yet. These rooms skip cleaning days and sit out grounds draws;
     the rotation moves on and picks them up again when they're back.
     Days that already happened never change.
   - **Tasks**: what gets cleaned each weekday.
   - **Notes**: standing notes shown on the roster page.
   - **Events**: inspections, drills, meetings (Type: `inspection`,
     `drill`, `meeting` or `other`).
4. **Make the two resident Forms** (copy the site owner's if they'll
   share them):
   - *Duty done*: a floor question (checkboxes, choices exactly matching
     the floor names in Rooms) and a date question titled
     "What day are you completing for?".
   - *Leave/TDY*: room number, start date, end date.
   In each Form: **Responses > Link to Sheets > Select existing
   spreadsheet** and pick your workbook. Each Form adds a tab; put those
   tab names in Settings (*Duty form responses tab*, *Leave form
   responses tab*), along with each Form's link.
5. **Publish it.** In the workbook: **File > Share > Publish to web >
   Entire document > Microsoft Excel (.xlsx) > Publish**. Send that link
   to the site owner. Only the site reads it; only room numbers and the
   Form answers the site uses (no emails) end up on the public site.
6. The site owner adds your building. Within an hour your pages work.
   Open your manager page to check.

Keep it to room numbers. No names or phone numbers: the site is public.

## Day to day

Edit the workbook. Changes show within about an hour. If something you
typed can't be read (a date in the wrong format, a room that isn't on the
Rooms tab), your manager page says which tab and row, and the site keeps
showing your last good data until you fix it. Nothing breaks for
residents in the meantime.

## Handing over when you leave

Before you leave: **Share > (new manager) > Editor**, then
**Transfer ownership** to them, and tell the site owner. If you leave
without doing this, the site owner still has editor access and can make
a copy for the next manager.

## For the site owner

**Add a building.** Add a row to `data/buildings.csv`:

```
building,name,workbook
25412,Building 25412,
25500,Building 25500,https://docs.google.com/spreadsheets/d/e/.../pub?output=xlsx
```

`building` is the id used in links (letters, digits, dashes). The first
row is the default building. Commit; the next sync (it runs on every push
to `data/` and hourly) creates `data/buildings/<id>/` from the workbook
and builds the building's pages. A building with no workbook link is
edited in the repo instead (see `data/README.md`).

**Backups.** Every change to a workbook is saved into
`data/buildings/<id>/` in the repo. If a workbook is lost, rebuild one
from the backup and give it to the new manager:

```
python3 scripts/export_workbook.py --building 25500 building-25500.xlsx
```

Then upload it to Drive, open it as a Google Sheet, relink the Forms
(step 4), publish (step 5) and replace the link in `data/buildings.csv`.

**Moving a repo-edited building to a workbook** (including your own):
export it the same way, set it up as above, and add the link.

**Refresh the template** after changing the workbook layout:

```
python3 scripts/export_workbook.py --template docs/building-workbook-template.xlsx
```
