#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 00:30:00
#SBATCH -J t23-diag3
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_PYTHONUNBUFFERED=1
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }
hostname; date; ls -ld /localscratch; df -h /localscratch | cat
L=/localscratch/$USER; mkdir -p $L && cp -r $S/models/qwen0.5b $L/ && echo "copied to $L" ; ls $L
mkdir -p /dev/shm/$USER && cp -r $S/models/qwen0.5b /dev/shm/$USER/
B="--nv -B $S -B /localscratch"
run() { timeout 150 apptainer exec $B $S/vllm-gb10.sif python3 "$@"; echo "rc=$?"; }
say "A. NFS scratch, read() no mmap";     run $T/mmapcheck.py $S/models/qwen0.5b read 2>&1 | grep -v -E "^  File|^Thread"
say "B. NFS scratch, mmap->clone->cuda";  run $T/mmapcheck.py $S/models/qwen0.5b clone 2>&1 | grep -v -E "^  File|^Thread"
say "C. local nvme ext4, mmap->cuda";     run $T/mmapcheck.py $L/qwen0.5b mmap 2>&1 | grep -v -E "^  File|^Thread"
say "D. /dev/shm tmpfs, mmap->cuda";      run $T/mmapcheck.py /dev/shm/$USER/qwen0.5b mmap 2>&1 | grep -v -E "^  File|^Thread"
say "E. NFS scratch, mmap->cuda (expected to hang)"; run $T/mmapcheck.py $S/models/qwen0.5b mmap 2>&1 | grep -v -E "^Thread" | head -30
say "F. full transformers load+generate from local nvme"; run $T/loadcheck.py $L/qwen0.5b 2>&1 | grep -v -E "^  File|^Thread"
say "G. bare miniforge env, NFS mmap->cuda"; timeout 150 $HOME/miniforge3/envs/gb10/bin/python $T/mmapcheck.py $S/models/qwen0.5b mmap 2>&1 | grep -v -E "^Thread" | head -20; echo "rc=$?"
rm -rf /dev/shm/$USER $L
say end
