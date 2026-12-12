# Engine corpus tier: the baseline

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49015377675.

## Engine corpus, through the adapter

55 files: 51 imported, 51 prepared, 44 meshed (verdicts: pass 31, warn 12, fail 1); 733 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s | Light lane |
|---|---|---|---|---|---|---|---|---|---|
| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.7 | yes, 10 s |
| A02 | A/A02_cylinder_r25_h100.step | ok | 1 / 3 | ok | ok | 17,699 | pass (0 / 0) | 7.2 | yes, 9 s |
| A03 | A/A03_sphere_r50.step | ok | 1 / 1 | ok | ok | 16,814 | pass (0 / 0) | 6.9 | yes, 9 s |
| A04 | A/A04_tube_ri20_ro25_l200.step | ok | 1 / 4 | ok | ok | 8,180 | pass (0 / 0) | 7.4 | yes, 9 s |
| A05 | A/A05_torus_R60_r10.step | ok | 1 / 1 | ok | ok | 2,151 | pass (0 / 0) | 7.3 | yes, 9 s |
| A06 | A/A06_cantilever_200x20x20.step | ok | 1 / 6 | ok | ok | 2,051 | pass (0 / 0) | 6.5 | yes, 8 s |
| B01 | B/B01_thin_plate_1mm_slot.step | ok | 1 / 11 | ok | ok | 68,304 | warn (0 / 27) | 12.2 | yes, 14 s |
| B02 | B/B02_shelled_box_1p5.step | ok | 1 / 11 | ok | ok | 49,559 | warn (0 / 16) | 10.3 | yes, 13 s |
| B03 | B/B03_block_tiny_fillet_chamfer.step | ok | 1 / 10 | ok | refused: mesh_too_large |  |  | 24.7 | yes, 28 s |
| B04 | B/B04_plate_pinhole_sliver.step | ok | 1 / 13 | ok | refused: mesh_too_large |  |  | 36.0 | yes, 38 s |
| B05 | B/B05_selection_fixture.step | ok | 1 / 31 | ok | ok | 26,006 | pass (0 / 0) | 10.2 | yes, 12 s |
| C01 | C/C01_stack_touching.step | ok | 2 / 12 | ok | ok | 24,978 | pass (0 / 0) | 8.4 | yes, 10 s |
| C02 | C/C02_overlap_2mm.step | ok | 2 / 12 | ok | ok | 25,114 | pass (0 / 0) | 8.0 | yes, 10 s |
| C03 | C/C03_gaps_0p05_and_0p5.step | ok | 3 / 18 | ok | ok | 14,089 | pass (0 / 0) | 7.3 | yes, 9 s |
| C04 | C/C04_groups_tie_3body.step | ok | 3 / 18 | ok | ok | 8,507 | pass (0 / 0) | 7.3 | yes, 9 s |
| C05 | C/C05_pin_in_hole_clearance.step | ok | 3 / 16 | ok | ok | 8,732 | pass (0 / 0) | 7.1 | yes, 9 s |
| D01 | D/D01_bar_format_parity.step | ok | 1 / 7 | ok | ok | 3,842 | pass (0 / 0) | 6.6 | yes, 9 s |
| D02 | D/D02_cube_in_inches.step | ok | 1 / 6 | ok | ok | 31,826 | pass (0 / 0) | 7.8 | yes, 10 s |
| D03 | D/D03_cube_in_metres.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.8 | yes, 10 s |
| D04 | D/D04_open_shell_box.step | refused: open_sheet |  |  |  |  |  | 1.0 | yes, 2 s |
| E01 | E/E01_bracket_hole_moved.v1.step | ok | 2 / 16 | ok | ok | 5,665 | pass (0 / 0) | 7.2 | yes, 9 s |
| E01 | E/E01_bracket_hole_moved.v2.step | ok | 2 / 16 | ok | ok | 5,666 | pass (0 / 0) | 7.1 | yes, 9 s |
| E02 | E/E02_assembly_reordered.v1.step | ok | 3 / 15 | ok | ok | 5,516 | pass (0 / 0) | 6.8 | yes, 9 s |
| E02 | E/E02_assembly_reordered.v2.step | ok | 3 / 15 | ok | ok | 5,481 | pass (0 / 0) | 6.9 | yes, 9 s |
| E03 | E/E03_bracket_mm_vs_in.v1.step | ok | 2 / 14 | ok | ok | 5,753 | pass (0 / 0) | 6.9 | yes, 9 s |
| E03 | E/E03_bracket_mm_vs_in.v2.step | ok | 2 / 14 | ok | ok | 5,657 | pass (0 / 0) | 6.9 | yes, 9 s |
| E04 | E/E04_block_fillet_added.v1.step | ok | 2 / 12 | ok | ok | 19,150 | pass (0 / 0) | 7.5 | yes, 10 s |
| E04 | E/E04_block_fillet_added.v2.step | ok | 2 / 13 | ok | ok | 18,595 | pass (0 / 0) | 7.5 | yes, 10 s |
| F01 | F/F01_self_intersecting.step | ok | 1 / 9 | ok | refused: mesher_failed |  |  | 6.6 | yes, 8 s |
| F02 | F/F02_edge_contact_nonmanifold.step | ok | 2 / 12 | ok | ok | 12,713 | pass (0 / 0) | 7.5 | yes, 9 s |
| F03 | F/F03_perforated_block_100.step | ok | 1 / 106 | ok | ok | 809,553 | warn (0 / 44) | 155.0 | yes, 156 s |
| F04 | F/F04_needle_1000_to_1.step | ok | 1 / 6 | ok | ok | 12,096 | pass (0 / 0) | 7.7 | yes, 10 s |
| F05 | F/F05_corrupt_inputs.zero.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.truncated.step | refused: step_unreadable |  |  |  |  |  | 0.9 | yes, 2 s |
| F05 | F/F05_corrupt_inputs.png.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| D06 | D/D06_named_assembly.step | ok | 3 / 16 | ok | ok | 2,979 | fail (1 / 0) | 6.7 | yes, 9 s |
| G03 | G/G03_block_strip_faces.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 22.6 | yes, 24 s |
| G01 | G/G01_instanced_assembly.step | ok | 19 / 212 | ok | ok | 62,522 | warn (0 / 5) | 24.7 | yes, 30 s |
| G02 | G/G02_block_defeature_fixture.step | ok | 1 / 37 | ok | refused: mesh_too_large |  |  | 34.7 | yes, 36 s |
| H01 | H/H01_stepped_shaft.step | ok | 1 / 7 | ok | ok | 5,101 | pass (0 / 0) | 6.8 | yes, 9 s |
| H02 | H/H02_flange_hub_bolt_holes.step | ok | 1 / 12 | ok | ok | 12,309 | warn (0 / 1) | 8.2 | yes, 10 s |
| H03 | H/H03_l_bracket_holes_both_legs.step | ok | 1 / 11 | ok | ok | 8,084 | pass (0 / 0) | 7.2 | yes, 9 s |
| H04 | H/H04_t_bracket.step | ok | 1 / 13 | ok | ok | 7,590 | pass (0 / 0) | 7.2 | yes, 9 s |
| H05 | H/H05_ribbed_plate.step | ok | 1 / 21 | ok | ok | 5,226 | warn (0 / 7) | 7.2 | yes, 9 s |
| H06 | H/H06_tapered_ring.step | ok | 1 / 4 | ok | ok | 9,314 | pass (0 / 0) | 6.8 | yes, 9 s |
| H07 | H/H07_plate_side_boss.step | ok | 1 / 11 | ok | ok | 51,534 | pass (0 / 0) | 9.9 | yes, 12 s |
| I01 | I/I01_block_knife_edge.step | ok | 1 / 7 | ok | refused: mesh_too_large |  |  | 24.5 | yes, 27 s |
| I02 | I/I02_overlapping_faces.step | ok | 1 / 8 | ok | refused: mesher_failed |  |  | 6.1 | yes, 8 s |
| J01 | J/J01_enclosure_lip_holes.step | ok | 1 / 18 | ok | ok | 94,180 | warn (0 / 6) | 15.0 | yes, 17 s |
| J02 | J/J02_ribbed_bracket_holes.step | ok | 1 / 17 | ok | ok | 12,599 | warn (0 / 5) | 8.3 | yes, 10 s |
| J03 | J/J03_tube_end_plate.step | ok | 1 / 5 | ok | ok | 123,781 | warn (0 / 8) | 20.0 | yes, 22 s |
| J07 | J/J07_bolted_flange_pair.step | ok | 36 / 259 | ok | ok | 98,060 | warn (0 / 58) | 43.5 | yes, 50 s |
| J04 | J/J04_stepped_tapered_plate.step | ok | 1 / 11 | ok | ok | 190,817 | pass (0 / 0) | 21.8 | yes, 23 s |
| J05 | J/J05_hopper_collar.step | ok | 1 / 14 | ok | ok | 53,524 | warn (0 / 6) | 11.6 | yes, 13 s |
| J06 | J/J06_plate_frame_boss.step | ok | 3 / 18 | ok | ok | 10,846 | warn (0 / 2) | 7.8 | yes, 9 s |

## Pilot models, through the adapter

62 files: 51 imported, 51 prepared, 18 meshed (verdicts: pass 2, warn 14, fail 2); 3972 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s |
|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller_gmn50.step | ok | 1 / 739 | ok | fault: topology_mismatch |  |  | 120.9 |
| krc_actuator | krc_actuator.step | time limit |  |  |  |  |  | 600.3 |
| chess_clock | chess_clock.step | ok | 2 / 154 | ok | refused: mesh_too_large |  |  | 99.4 |
| knight | knight.step | ok | 1 / 28 | ok | fault: handover_mismatch |  |  | 67.5 |
| foxtrot_abstract_pca | foxtrot_abstract_pca.step | ok | 2 / 9 | ok | ok | 51,273 | warn (0 / 37) | 12.2 |
| foxtrot_cube_hole | foxtrot_cube_hole.step | ok | 1 / 7 | ok | fault: topology_mismatch |  |  | 6.0 |
| heatsink_w50_l100 | heatsink_w50_l100.step | ok | 13 / 78 | ok | ok | 70,244 | warn (0 / 22) | 19.6 |
| gt2_pulley_20t | gt2_pulley_20t.step | ok | 3 / 10 | ok | ok | 16,336 | warn (0 / 2) | 9.9 |
| chess_bishop | chess_bishop.step | ok | 1 / 28 | ok | fault: topology_mismatch |  |  | 42.5 |
| chess_king | chess_king.step | ok | 1 / 33 | ok | fault: topology_mismatch |  |  | 24.0 |
| chess_pawn | chess_pawn.step | ok | 1 / 21 | ok | ok | 69,246 | fail (109 / 136) | 38.0 |
| chess_rook | chess_rook.step | ok | 1 / 41 | ok | fault: topology_mismatch |  |  | 16.2 |
| foxtrot_cuboid | foxtrot_cuboid.step | ok | 1 / 6 | ok | ok | 18,822 | pass (0 / 0) | 8.0 |
| so101_base | so101_base.step | ok | 1 / 572 | ok | fault: topology_mismatch |  |  | 42.3 |
| so101_base_motor_holder | so101_base_motor_holder.step | ok | 1 / 173 | ok | fault: topology_mismatch |  |  | 41.7 |
| so101_moving_jaw | so101_moving_jaw.step | ok | 1 / 189 | ok | fault: topology_mismatch |  |  | 58.6 |
| so101_wrist_roll_follower | so101_wrist_roll_follower.step | ok | 1 / 237 | ok | fault: topology_mismatch |  |  | 85.0 |
| so101_handle | so101_handle.step | ok | 1 / 34 | ok | fault: topology_mismatch |  |  | 45.9 |
| so101_trigger | so101_trigger.step | ok | 1 / 83 | ok | fault: topology_mismatch |  |  | 20.5 |
| so101_wrist_roll_leader | so101_wrist_roll_leader.step | ok | 1 / 178 | ok | fault: topology_mismatch |  |  | 20.8 |
| so101_motor_holder_base | so101_motor_holder_base.step | ok | 1 / 204 | ok | fault: topology_mismatch |  |  | 27.6 |
| so101_motor_holder_wrist | so101_motor_holder_wrist.step | ok | 1 / 182 | ok | fault: topology_mismatch |  |  | 33.0 |
| so101_rotation_pitch | so101_rotation_pitch.step | ok | 1 / 229 | ok | ok | 331,848 | fail (30 / 184) | 72.4 |
| so101_assembly | so101_assembly.step | fault: handover_mismatch |  |  |  |  |  | 35.8 |
| so101_seeed_plate | so101_seeed_plate.step | ok | 1 / 37 | ok | ok | 32,744 | warn (0 / 5) | 13.7 |
| so101_under_arm | so101_under_arm.step | ok | 1 / 295 | ok | fault: topology_mismatch |  |  | 54.1 |
| so101_upper_arm | so101_upper_arm.step | ok | 1 / 326 | ok | fault: topology_mismatch |  |  | 27.9 |
| so101_waveshare_plate | so101_waveshare_plate.step | ok | 1 / 37 | ok | ok | 9,599 | warn (0 / 4) | 10.6 |
| so101_wrist_roll_pitch | so101_wrist_roll_pitch.step | fault: handover_mismatch |  |  |  |  |  | 2.6 |
| so_4040_base_mount | so_4040_base_mount.step | ok | 1 / 178 | ok | fault: topology_mismatch |  |  | 42.4 |
| so_camera_wrist_mount | so_camera_wrist_mount.step | ok | 1 / 52 | ok | ok | 74,543 | warn (0 / 3) | 24.5 |
| so_d405_holder | so_d405_holder.step | ok | 1 / 286 | ok | fault: topology_mismatch |  |  | 67.2 |
| so_plug_camera_mount | so_plug_camera_mount.step | ok | 1 / 125 | ok | fault: topology_mismatch |  |  | 43.9 |
| odri_pulley_center | odri_pulley_center.step | refused: unit_unreadable |  |  |  |  |  | 0.0 |
| odri_pulley_motor | odri_pulley_motor.step | refused: unit_unreadable |  |  |  |  |  | 0.0 |
| odri_biped_6dof | odri_biped_6dof.step | refused: unit_unreadable |  |  |  |  |  | 3.9 |
| odri_foot_structure | odri_foot_structure.step | refused: unit_unreadable |  |  |  |  |  | 0.1 |
| odri_lower_leg_base | odri_lower_leg_base.step | refused: unit_unreadable |  |  |  |  |  | 0.1 |
| odri_lower_leg_fork | odri_lower_leg_fork.step | refused: unit_unreadable |  |  |  |  |  | 0.1 |
| fc_duct_circular_reduction | fc_duct_circular_reduction.step | ok | 2 / 16 | ok | refused: mesh_too_large |  |  | 201.3 |
| fc_duct_circular_bend_reduction | fc_duct_circular_bend_reduction.step | ok | 4 / 16 | ok | refused: mesh_too_large |  |  | 177.6 |
| fc_duct_chamfered_rect_bend | fc_duct_chamfered_rect_bend.step | ok | 2 / 52 | ok | refused: mesh_too_large |  |  | 97.2 |
| fc_duct_extended_rect_bend | fc_duct_extended_rect_bend.step | ok | 4 / 76 | ok | fault: topology_mismatch |  |  | 13.9 |
| fc_duct_radius_elbow_transition | fc_duct_radius_elbow_transition.step | ok | 3 / 49 | ok | refused: mesh_too_large |  |  | 205.0 |
| fc_duct_rect_reduction | fc_duct_rect_reduction.step | ok | 4 / 52 | ok | refused: mesh_too_large |  |  | 106.3 |
| fc_duct_rect_circular_bend | fc_duct_rect_circular_bend.step | fault: handover_mismatch |  |  |  |  |  | 1.0 |
| fc_duct_square_round_transition | fc_duct_square_round_transition.step | fault: handover_mismatch |  |  |  |  |  | 2.0 |
| fc_flange_dn15_fig130 | fc_flange_dn15_fig130.step | ok | 1 / 10 | ok | fault: topology_mismatch |  |  | 7.5 |
| fc_flange_dn15_stamped | fc_flange_dn15_stamped.step | ok | 1 / 19 | ok | ok | 190,977 | warn (0 / 13) | 67.7 |
| fc_pvc_elbow_32 | fc_pvc_elbow_32.step | ok | 1 / 22 | ok | ok | 144,464 | warn (0 / 5) | 57.9 |
| fc_pvc_tee_32 | fc_pvc_tee_32.step | ok | 1 / 25 | ok | fault: topology_mismatch |  |  | 7.7 |
| fc_water_tank_500l_flat | fc_water_tank_500l_flat.step | ok | 1 / 30 | ok | ok | 17,879 | warn (0 / 15) | 9.7 |
| fc_water_tank_500l | fc_water_tank_500l.step | ok | 1 / 13 | ok | ok | 244,957 | warn (0 / 1) | 32.1 |
| fc_racor | fc_racor.step | ok | 1 / 37 | ok | fault: topology_mismatch |  |  | 27.3 |
| fc_corner_bracket_2020 | fc_corner_bracket_2020.step | ok | 1 / 40 | ok | ok | 13,779 | pass (0 / 0) | 11.2 |
| fc_kfl08 | fc_kfl08.step | ok | 35 / 324 | ok | fault: topology_mismatch |  |  | 340.3 |
| fc_kp08 | fc_kp08.step | ok | 35 / 332 | ok | fault: topology_mismatch |  |  | 279.4 |
| fc_shf08 | fc_shf08.step | ok | 1 / 31 | ok | ok | 36,103 | warn (0 / 55) | 13.0 |
| fc_sk08 | fc_sk08.step | ok | 1 / 23 | ok | ok | 107,794 | warn (0 / 2) | 18.8 |
| fc_blower_50 | fc_blower_50.step | ok | 2 / 186 | ok | ok | 379,510 | warn (0 / 152) | 85.1 |
| fc_fan_40 | fc_fan_40.step | ok | 1 / 172 | ok | refused: mesh_too_large |  |  | 271.3 |
| fc_fan_50 | fc_fan_50.step | ok | 2 / 93 | ok | ok | 396,681 | warn (0 / 8) | 99.0 |

## Pilot models, the engine alone (its own deck, CalculiX)

47 of 62 models solvable (75.8 %): 62 imported, 47 meshed, 47 decks valid

| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable | Time s | Why not |
|---|---|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller | yes | no |  |  | no | no | no | 24.7 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| krc_actuator | bolted_assembly | yes | no |  |  | no | no | no | 204.1 | mesh: Body 'ボード (4)' (volume 171) estimated at 1,611,520 tetrahedra (2,336,704 nodes) exceeds the per-part element cap of 500,000 tetrahedra (725,000 nodes). Its smal |
| chess_clock | general | yes | yes | warn | 10,670 | yes | yes | yes | 6.1 |  |
| knight | general | yes | yes | warn | 28,678 | yes | yes | yes | 25.1 |  |
| foxtrot_abstract_pca | general | yes | yes | pass | 3,687 | yes | yes | yes | 1.7 |  |
| foxtrot_cube_hole | general | yes | yes | pass | 20,760 | yes | yes | yes | 9.5 |  |
| heatsink_w50_l100 | general | yes | yes | warn | 23,507 | yes | yes | yes | 9.5 |  |
| gt2_pulley_20t | general | yes | yes | pass | 15,641 | yes | yes | yes | 6.9 |  |
| chess_bishop | general | yes | no |  |  | no | no | no | 12.3 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 17 |
| chess_king | general | yes | yes | warn | 51,507 | yes | yes | yes | 39.5 |  |
| chess_pawn | general | yes | yes | warn | 26,886 | yes | yes | yes | 19.3 |  |
| chess_rook | general | yes | yes | warn | 44,128 | yes | yes | yes | 49.8 |  |
| foxtrot_cuboid | general | yes | yes | pass | 17,183 | yes | yes | yes | 8.4 |  |
| so101_base | general | yes | yes | warn | 82,611 | yes | yes | yes | 45.0 |  |
| so101_base_motor_holder | bracket | yes | yes | warn | 171,620 | yes | yes | yes | 112.0 |  |
| so101_moving_jaw | general | yes | no |  |  | no | no | no | 10.4 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| so101_wrist_roll_follower | general | yes | yes | warn | 139,806 | yes | yes | yes | 250.1 |  |
| so101_handle | general | yes | no |  |  | no | no | no | 7.3 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_trigger | general | yes | yes | warn | 28,244 | yes | yes | yes | 13.8 |  |
| so101_wrist_roll_leader | general | yes | no |  |  | no | no | no | 6.5 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_motor_holder_base | bracket | yes | yes | warn | 67,898 | yes | yes | yes | 34.5 |  |
| so101_motor_holder_wrist | bracket | yes | yes | warn | 72,963 | yes | yes | yes | 32.2 |  |
| so101_rotation_pitch | general | yes | yes | warn | 52,385 | yes | yes | yes | 31.8 |  |
| so101_assembly | bolted_assembly | yes | no |  |  | no | no | no | 346.2 | mesh: Volume meshing failed: The 1D mesh seems not to be forming a closed loop |
| so101_seeed_plate | bracket | yes | yes | warn | 16,468 | yes | yes | yes | 5.6 |  |
| so101_under_arm | general | yes | yes | warn | 42,492 | yes | yes | yes | 23.0 |  |
| so101_upper_arm | general | yes | yes | warn | 45,451 | yes | yes | yes | 23.2 |  |
| so101_waveshare_plate | bracket | yes | yes | warn | 9,851 | yes | yes | yes | 4.0 |  |
| so101_wrist_roll_pitch | general | yes | yes | warn | 15,966 | yes | yes | yes | 27.7 |  |
| so_4040_base_mount | bracket | yes | yes | warn | 131,487 | yes | yes | yes | 77.7 |  |
| so_camera_wrist_mount | bracket | yes | yes | pass | 71,279 | yes | yes | yes | 44.1 |  |
| so_d405_holder | bracket | yes | yes | warn | 153,752 | yes | yes | yes | 175.7 |  |
| so_plug_camera_mount | bracket | yes | yes | warn | 113,905 | yes | yes | yes | 61.6 |  |
| odri_pulley_center | general | yes | yes | warn | 103,640 | yes | yes | yes | 51.7 |  |
| odri_pulley_motor | general | yes | yes | pass | 26,028 | yes | yes | yes | 12.6 |  |
| odri_biped_6dof | bolted_assembly | yes | no |  |  | no | no | no | 322.2 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 5821 surface 5854 |
| odri_foot_structure | general | yes | yes | warn | 101,472 | yes | yes | yes | 69.4 |  |
| odri_lower_leg_base | general | yes | yes | warn | 115,653 | yes | yes | yes | 75.2 |  |
| odri_lower_leg_fork | general | yes | yes | warn | 29,103 | yes | yes | yes | 13.2 |  |
| fc_duct_circular_reduction | sheet_metal | yes | yes | warn | 15,151 | yes | yes | yes | 11.3 |  |
| fc_duct_circular_bend_reduction | sheet_metal | yes | no |  |  | no | no | no | 10.9 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 1 surface 2 |
| fc_duct_chamfered_rect_bend | sheet_metal | yes | yes | warn | 20,449 | yes | yes | yes | 12.9 |  |
| fc_duct_extended_rect_bend | sheet_metal | yes | no |  |  | no | no | no | 5.7 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_radius_elbow_transition | sheet_metal | yes | no |  |  | no | no | no | 33.9 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_rect_reduction | sheet_metal | yes | yes | warn | 17,917 | yes | yes | yes | 11.2 |  |
| fc_duct_rect_circular_bend | sheet_metal | yes | yes | warn | 717 | yes | yes | yes | 1.7 |  |
| fc_duct_square_round_transition | sheet_metal | yes | no |  |  | no | no | no | 35.0 | mesh: no result (exit code -11): exit code -11 |
| fc_flange_dn15_fig130 | pressure | yes | yes | pass | 8,397 | yes | yes | yes | 3.7 |  |
| fc_flange_dn15_stamped | pressure | yes | yes | warn | 121,606 | yes | yes | yes | 72.4 |  |
| fc_pvc_elbow_32 | pressure | yes | yes | warn | 96,154 | yes | yes | yes | 50.5 |  |
| fc_pvc_tee_32 | pressure | yes | yes | pass | 8,504 | yes | yes | yes | 3.6 |  |
| fc_water_tank_500l_flat | pressure | yes | yes | warn | 11,647 | yes | yes | yes | 5.5 |  |
| fc_water_tank_500l | pressure | yes | yes | warn | 32,997 | yes | yes | yes | 28.0 |  |
| fc_racor | pressure | yes | no |  |  | no | no | no | 3.2 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_corner_bracket_2020 | casting | yes | yes | pass | 13,219 | yes | yes | yes | 5.8 |  |
| fc_kfl08 | casting | yes | no |  |  | no | no | no | 119.9 | mesh: Volume meshing failed: Embedded edge node 750 is on the seam edge of surface 341 and no appropriate point could be found! |
| fc_kp08 | casting | yes | no |  |  | no | no | no | 382.8 | mesh: no result (exit code -11): Warning : 160 elements remain invalid in surface 49 |
| fc_shf08 | casting | yes | yes | warn | 10,916 | yes | yes | yes | 4.6 |  |
| fc_sk08 | casting | yes | yes | pass | 10,452 | yes | yes | yes | 3.9 |  |
| fc_blower_50 | impeller | yes | yes | warn | 67,397 | yes | yes | yes | 70.4 |  |
| fc_fan_40 | impeller | yes | yes | warn | 16,783 | yes | yes | yes | 8.6 |  |
| fc_fan_50 | impeller | yes | yes | warn | 23,750 | yes | yes | yes | 17.5 |  |
