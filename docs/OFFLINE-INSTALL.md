# VIPERS HOSPITAL: installing at a hospital without internet

## What you need

- A server with 4 or more processor cores, 16 GB of memory and an SSD of 120 GB or more, on a battery backup (UPS).
- Ubuntu Server 24.04 (64-bit), freshly installed, with the correct date and time.
- A fixed number for the server on the hospital network (set it in the router).
- The package folder on a USB disk, and a second USB disk (or network folder) for backups.

## Install

1. Plug in the USB disk, open its folder on the server and run:

   ```
   sudo bash install.sh --hospital "Name of the hospital" --town Gulu --street "Plot 4, Hospital Road" --phone "+256 ..."
   ```

   It takes about 25 minutes (more on a slower disk) and needs no answers. If it stops, it says why; correct that and run the same command again.
   If you were given a corrected package after a stop, run the same command from the new folder: it continues with the new files.
   With the hospital's own wards add `--wards wards.tsv` (one line each: name, tab, bed prefix, tab, rows, tab, beds per row).
   For a practice server with role cards add `--training`.

2. Create an account for every person: `sudo vipers-staff`. Each first password is shown once.

3. Set up the second backup place: `sudo bash /opt/vipers/scripts/backup-copy.sh setup /mnt/backup`. **Write the backup key on
   paper and keep it away from the server.** Then run `sudo bash /opt/vipers/scripts/backup-copy.sh now` and see "read back and checked".

4. On every computer and phone, once: open `http://<server number>/setup` and follow the three steps.

## Every day

- The system backs itself up at 02:30. `sudo bash /opt/vipers/scripts/backup-copy.sh status` shows the last good second copy.
- If the second copy is missing or older than a day and a half, the administrator sees "Backup needs attention" on the Home screen.
- After a power cut the server starts everything by itself in 5 to 10 minutes. Until then the sign-in page says that the system is
  starting, and continues by itself.
- `sudo vipers health` shows whether everything runs.
- If new patients do not reach Billing, the server tries to repair it by itself; after about 10 minutes the administrator sees "Billing needs
  attention" on the Home screen.

## If the server is lost

Install a new server from the same package, connect the backup disk and run
`sudo bash /opt/vipers/scripts/restore-copy.sh restore /mnt/backup/vipers-....backup`. It asks for the backup key. Computers do not
have to be set up again, because the certificate comes back too. `restore-copy.sh check <file>` tests a copy without changing
anything: do it once a month.

## A newer version

Open the new package's folder on the server and run `sudo bash install.sh --update`. It saves all records, takes 2 to 5 minutes
(people should save and log out), and checks everything. If a check fails it puts the old version back by itself.

## If the server's number or names change

`sudo bash /opt/vipers/scripts/lan.sh set --ip 192.168.1.20`

## Not included offline

Ask Vipers AI answers only from its built-in help. Certificates depend on the server's clock: keep the date right.
