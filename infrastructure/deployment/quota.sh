# Sourced by the host CLI and the Linux filesystem test.
apply_project_quota() {
  local home=$1 workspace=$2 project=$3 kib=$4 inodes=$5 mount path assigned current=0 report
  for path in "$home" "$workspace"; do
    [[ "$path" =~ ^/[a-zA-Z0-9/_+.-]+$ && -d "$path" && ! -L "$path" ]] || fail 'Use local Docker volumes on paths without spaces.'
    [[ "$(findmnt -n -o FSTYPE --target "$path")" == xfs ]] || fail 'Agent volumes must be on XFS with project quotas enabled.'
    assigned=$(LC_ALL=C xfs_io -r -c stat "$path" | awk '$1=="fsxattr.projid" {print $NF}')
    [[ "$assigned" == 0 || "$assigned" == "$project" ]] || fail "Volume already belongs to another project: $path"
    if [[ "$assigned" == "$project" ]]; then current=1; fi
  done
  mount=$(findmnt -n -o TARGET --target "$home")
  [[ "$mount" == "$(findmnt -n -o TARGET --target "$workspace")" ]] || fail 'Both volumes must be on the same XFS mount.'
  report=$(LC_ALL=C xfs_quota -x -c 'state -p' "$mount")
  [[ "$report" == *'Accounting: ON'* && "$report" == *'Enforcement: ON'* ]] ||
    fail 'Project quota accounting and enforcement must both be enabled.'
  if [[ "$current" == 0 ]]; then
    report=$(LC_ALL=C xfs_quota -x -c "report -p -i -N -n -L $project -U $project" "$mount")
    if awk -v project="$project" '$1==project || $1=="#"project {if ($2!=0 || $3!=0 || $4!=0) found=1} END {exit !found}' <<< "$report"; then
      fail "XFS project $project is already assigned. Choose a different project ID."
    fi
    report=$(LC_ALL=C xfs_quota -x -c "report -p -b -N -n -L $project -U $project" "$mount")
    if awk -v project="$project" '$1==project || $1=="#"project {if ($2!=0 || $3!=0 || $4!=0) found=1} END {exit !found}' <<< "$report"; then
      fail "XFS project $project already has a block quota. Choose a different project ID."
    fi
  fi
  for path in "$home" "$workspace"; do
    LC_ALL=C xfs_quota -x -c "project -s -p $path $project" "$mount"
  done
  LC_ALL=C xfs_quota -x -c "limit -p bhard=${kib}k ihard=$inodes $project" "$mount"
  for path in "$home" "$workspace"; do
    read -r blocks block_size files < <(stat -f -c '%b %S %c' "$path")
    ((blocks > 0 && blocks * block_size <= kib * 1024 && files > 0 && files <= inodes)) ||
      fail "XFS did not report the expected quota on $path."
  done
}
