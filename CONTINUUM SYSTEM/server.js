"use strict";

const http = require("http");
const path = require("path");
const { createContinuumSubsystem } = require("./continuum");

const { PRODUCT_VERSION } = require("./continuum/release");

const RUNTIME_VERSION = PRODUCT_VERSION;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4319;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Sentra-Continuum-Runtime": "local-production"
  });
  res.end(JSON.stringify(body, null, 2));
}

function createContinuumServer(options = {}) {
  const host = String(options.host || process.env.SENTRA_CONTINUUM_HOST || process.env.SENTRA_CONTINUUM_LAB_HOST || DEFAULT_HOST);
  if (!LOOPBACK_HOSTS.has(host)) {
    const error = new Error("Continuum Local Production is restricted to this computer.");
    error.code = "CONTINUUM_NON_LOOPBACK_BLOCKED";
    throw error;
  }

  const portValue = options.port ?? process.env.SENTRA_CONTINUUM_PORT ?? process.env.SENTRA_CONTINUUM_LAB_PORT ?? DEFAULT_PORT;
  const port = Number(portValue);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("SENTRA_CONTINUUM_PORT must be a valid TCP port.");
  }

  const dataDir = path.resolve(
    options.dataDir ||
    process.env.SENTRA_CONTINUUM_DATA_DIR ||
    process.env.SENTRA_CONTINUUM_LAB_DATA_DIR ||
    path.join(__dirname, ".continuum-data")
  );

  const subsystem = createContinuumSubsystem({
    dataDir,
    ownerActor: options.ownerActor || "elliott",
    authoritySecret: options.authoritySecret,
    ownerGuard: options.ownerGuard,
    coreBridge: options.coreBridge,
    coreBridgeMode: options.coreBridgeMode || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || "sealed",
    coreBridgeSecret: options.coreBridgeSecret || process.env.SENTRA_CONTINUUM_BRIDGE_SECRET || "",
    coreBridgePinnedIdentityFingerprint: options.coreBridgePinnedIdentityFingerprint || process.env.SENTRA_CONTINUUM_PINNED_IDENTITY_FINGERPRINT || "",
    coreBridgeHost: options.coreBridgeHost || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_HOST || "127.0.0.1",
    coreBridgePort: options.coreBridgePort || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_PORT || 4190,
    coreBridgeTransportLabel: options.coreBridgeTransportLabel || process.env.SENTRA_CONTINUUM_CORE_TRANSPORT_LABEL || "local-protected-endpoint",
    coreBridgeRemoteLabel: options.coreBridgeRemoteLabel || process.env.SENTRA_CONTINUUM_CORE_REMOTE_LABEL || "Sentra protected endpoint",
    operatorMode: options.operatorMode || process.env.SENTRA_CONTINUUM_OPERATOR_MODE || "off",
    operatorPrinter: options.operatorPrinter || process.env.SENTRA_CONTINUUM_OPERATOR_PRINTER || "printer-one"
  });

  const server = http.createServer(async (req, res) => {
    try {
      const routePath = String(req.url || "/").split("?")[0];

      if (req.method === "GET" && routePath === "/") {
        res.writeHead(302, {
          Location: "/continuum",
          "Cache-Control": "no-store",
          "X-Sentra-Continuum-Runtime": "local-production"
        });
        res.end();
        return;
      }

      if (req.method === "GET" && routePath === "/healthz") {
        sendJson(res, 200, {
          ok: true,
          service: "sentra-continuum-local-production",
          version: RUNTIME_VERSION,
          runtime_mode: "local-production",
          authoring_mode: "production",
          local_source_of_truth: true,
          drawing_to_3d_available: true,
          object_scan_projection_available: true,
          visual_hull_draft_available: true,
          exploded_view_available: true,
          part_role_inference_available: true,
          orthographic_blueprint_available: true,
          professional_3d_studio_foundation: true,
          editable_mesh_tools_available: true,
          topology_inspection_available: true,
          subdivision_smoothing_deformers_available: true,
          material_preview_available: true,
          professional_geometry_core_available: true,
          geometry_component_picking_available: true,
          geometry_surface_modeling_available: true,
          geometry_surface_operations: ["planar", "nurbs", "loft", "revolve", "sweep", "boundary", "trim", "g0-g1-g2-match"],
          geometry_retopology_available: true,
          geometry_uv_foundation_available: true,
          model_import_workspace_up_axis: "y",
          model_import_source_up_axis_control: ["auto", "y", "z", "x"],
          model_import_auto_z_up_normalization: true,
          model_import_whole_assembly_grounding: true,
          model_import_individual_part_grounding: false,
          model_import_axis_assumption_recorded: true,
          image_forge_geometry_core_handoff_available: true,
          image_forge_cross_view_multisection_available: true,
          image_forge_closed_component_volume_fusion_available: true,
          image_forge_component_volume_section_count: 56,
          image_forge_surface_ring_samples: 20,
          image_forge_lateral_samples_per_station: 10,
          image_forge_front_back_contour_points_per_component: 56,
          image_forge_registered_contour_surface_fusion: true,
          image_forge_depth_center_uses_registered_depth_axis: true,
          image_forge_reference_fidelity_mask_contour_pipeline: "3.9.6-component-local-four-view-visual-hull",
          image_forge_accepted_reference_evidence_pipelines: ["3.9.0-reference-faithful-mask-envelope", "3.9.5-blueprint-four-view-vector-envelope"],
          image_forge_reference_contour_input_point_ceiling: false,
          image_forge_high_fill_mask_boxes_preserved: true,
          image_forge_convex_hull_only_contours: false,
          image_forge_registered_front_back_hard_surface_faces: true,
          image_forge_beveled_profile_rims: true,
          image_forge_generic_mannequin_envelope_fallback_allowed: false,
          image_forge_outward_mesh_winding_required: true,
          image_forge_open_component_edges_allowed: false,
          image_forge_nonmanifold_component_edges_allowed: false,
          image_forge_positive_enclosed_volume_required: true,
          image_forge_top_global_envelope_reused_for_hidden_lower_body: false,
          image_forge_whole_object_envelopes_can_inflate_components: false,
          image_forge_component_local_four_view_visual_hull: true,
          image_forge_component_local_side_top_intersection: true,
          image_forge_centerline_only_top_sampling: false,
          image_forge_robust_contour_regularization: true,
          image_forge_component_reprojection_validation: true,
          image_forge_reprojection_is_advisory_for_editable_drafts: false,
          image_forge_reprojection_build_gate_enforced: true,
          image_forge_selected_component_review_round_trip: true,
          image_forge_structured_component_inspector: true,
          image_forge_assembly_continuity_fitting_available: false,
          image_forge_assembly_continuity_diagnostics_available: true,
          image_forge_reference_placement_silent_translation_allowed: false,
          image_forge_surface_detail_projection_available: true,
          image_forge_surface_detail_registration_available: true,
          image_forge_surface_detail_geometry: "closed-shallow-front-panel-rails",
          image_forge_detail_rail_oriented_volume_validation: true,
          image_forge_invalid_optional_detail_nonfatal: true,
          image_forge_base_solid_validation_weakened: false,
          image_forge_local_side_top_depth_authority: true,
          image_forge_sentra_semantic_depth_required: false,
          image_forge_dual_threshold_depth_envelopes_always_available: true,
          image_forge_relative_xyz_applied_to_build_dimensions: true,
          image_forge_planar_component_face_caps: false,
          image_forge_piecewise_planar_component_faces: true,
          image_forge_preview_xyz_dimension_calibration_required: true,
          image_forge_controlled_component_bevels: true,
          image_forge_folded_cap_triangulation_allowed: false,
          image_forge_height_registered_surface_stations: 56,
          image_forge_front_back_perimeter_bridges_allowed: false,
          image_forge_geometric_fold_gate_required: true,
          image_forge_crossed_profile_connectors_allowed: false,
          image_forge_separately_pickable_preview_components: true,
          bidirectional_blueprint_reconstruction_available: true,
          bidirectional_blueprint_required_views: ["front", "back", "side", "top"],
          bidirectional_blueprint_side_top_sections_per_component: 56,
          bidirectional_blueprint_stable_component_ids: true,
          bidirectional_blueprint_rejects_exact_mesh_fields: true,
          bidirectional_blueprint_exact_original_mesh_embedded: false,
          fixed_scene_size_ceiling: false,
          fixed_camera_distance_ceiling: false,
          fixed_far_clip_ceiling: false,
          fixed_grid_extent_ceiling: false,
          fixed_image_derived_dimension_ceiling: false,
          fixed_reference_transform_scale_ceiling: false,
          fixed_depth_ratio_ceiling: false,
          fixed_component_count_ceiling: false,
          fixed_mesh_vertex_ceiling: false,
          fixed_model_import_triangle_ceiling: false,
          fixed_model_import_file_size_ceiling: false,
          fixed_import_disconnected_part_ceiling: false,
          fixed_pattern_instance_ceiling: false,
          fixed_modifier_history_ceiling: false,
          fixed_reference_editor_undo_ceiling: false,
          fixed_learning_record_retention_ceiling: false,
          fixed_surface_resolution_ceiling: false,
          fixed_curve_sample_ceiling: false,
          fixed_subdivision_level_ceiling: false,
          fixed_adaptive_mount_repair_point_ceiling: false,
          fixed_analysis_note_ceiling: false,
          fixed_source_material_batch_ceiling: false,
          fixed_project_list_ceiling: false,
          fixed_sentra_response_nesting_ceiling: false,
          fixed_mask_smoothing_pass_ceiling: false,
          fixed_mask_brush_size_ceiling: false,
          fixed_exploded_view_distance_ceiling: false,
          fixed_sculpt_iteration_ceiling: false,
          fixed_reality_measurement_ceiling: false,
          failure_diagnostics_truncated: false,
          adaptive_scene_camera_fit: true,
          adaptive_scene_clip_planes: true,
          adaptive_scene_grid_extent: true,
          viewport_large_mesh_uint32_indices: true,
          unbounded_scene_size_policy: "no-fixed-product-maximum; finite browser, GPU, memory, and numeric capacity still apply",
          full_rigging_animation_fx_render_pipeline_available: false,
          professional_capabilities_endpoint: "/api/sentra/continuum/professional-capabilities",
          professional_workspace_manager_available: true,
          workspace_layout_persistence_available: true,
          drawing_focus_canvas_available: true,
          drawing_pasteboard_navigation_available: true,
          professional_2d_studio_foundation: true,
          smart_source_image_layers_available: true,
          drawing_layer_masks_available: true,
          drawing_blend_modes_available: true,
          drawing_nondestructive_adjustments_available: true,
          drawing_export_formats: ["continuum2d-json", "svg", "png", "jpeg", "webp"],
          full_photoshop_class_parity_available: false,
          professional_drawing_capabilities_endpoint: "/api/sentra/continuum/professional-drawing-capabilities",
          professional_studio_menu_system: true,
          studio_specific_menu_profiles: ["3d-modeling", "drawing", "sketch", "blueprint", "scan", "image-forge"],
          menu_capability_status_reporting: true,
          professional_studio_menus_endpoint: "/api/sentra/continuum/professional-studio-menus",
          image_forge_reconstruction_studio: true,
          image_forge_scope_aware_registration: true,
          image_forge_real_scale_truth_gate: true,
          image_forge_two_pass_vision_consensus: true,
          image_forge_occlusion_aware_secondary_views: true,
          image_forge_unknown_not_fabricated_policy: true,
          image_forge_bounded_structural_recovery: true,
          image_forge_primary_recovery_truth_state: "calculated",
          image_forge_secondary_envelope_recovery: true,
          image_forge_secondary_recovery_synthesizes_component_identities: false,
          image_forge_four_view_structural_reconstruction: true,
          image_forge_required_views: ["front", "back", "side", "top"],
          image_forge_native_aspect_top_axis: "width-x/depth-z",
          image_forge_nondestructive_reference_editor: true,
          image_forge_reference_editor_affects_geometry: true,
          image_forge_structural_analysis_passes: 8,
          image_forge_bounded_regional_rescans: 2,
          image_forge_connection_gated_build_3d: true,
          image_forge_connection_semantic_views: ["front", "back"],
          image_forge_depth_support_views: ["side", "top"],
          image_forge_secondary_component_gaps_are_diagnostic_only: true,
          image_forge_dual_threshold_joint_corroboration: true,
          image_forge_wrist_connection_repair: true,
          image_forge_fresh_local_recovery_landmarks: true,
          image_forge_failed_sentra_landmark_reuse: false,
          image_forge_distal_arm_crop_expansion: true,
          image_forge_missing_component_diagnostics: true,
          image_forge_structured_sentra_response_adapter: true,
          image_forge_nested_and_double_encoded_json_recovery: true,
          image_forge_anchor_bounded_limb_recovery: true,
          image_forge_anchor_bounded_recovery_views: ["front", "back"],
          image_forge_anchor_bounded_recovery_requires_dual_mask_thresholds: true,
          image_forge_owner_fit_anchors_constrain_recovery_search: true,
          image_forge_owner_fit_anchors_generate_pixels: false,
          image_forge_build_registration_requirement_percent: 100,
          image_forge_manipulable_component_assembly: true,
          image_forge_movable_resizable_window: true,
          image_forge_minimize_preserves_live_3d: true,
          image_forge_direct_reference_free_transform: true,
          image_forge_editable_structural_anchors: true,
          image_forge_owner_labeled_component_points: true,
          image_forge_owner_evidence_add_move_relabel_delete: true,
          image_forge_side_owner_axes: "depth-z/height-y",
          image_forge_top_owner_axes: "width-x/depth-z",
          image_forge_relative_xyz_without_mm_scale: true,
          image_forge_owner_points_in_sentra_context: true,
          image_forge_owner_connection_proof_editor: true,
          image_forge_owner_connection_views: ["front", "back"],
          image_forge_owner_connection_truth_state: "user-confirmed-connection-point",
          image_forge_owner_connection_cross_view_residual_required: true,
          image_forge_default_subject_interpretation: "exterior_assembly",
          image_forge_internal_human_form_generation: false,
          image_forge_anatomical_terms_are_component_addresses_only: false,
          image_forge_anatomical_terms_support_human_fit_reasoning: true,
          image_forge_human_occupant_fit_reasoning: true,
          image_forge_occupant_fit_envelope_mesh_generation: false,
          image_forge_visible_exterior_evidence_is_geometry_authority: true,
          image_forge_humanoid_scaffold_geometry_shift_in_exterior_mode: false,
          image_forge_permanent_local_learning: true,
          image_forge_learning_model_version: subsystem.imageForgeLearning.summary().model_version,
          image_forge_learned_spatial_priors: subsystem.imageForgeLearning.summary().learned_priors,
          image_forge_learning_model_rollback: true,
          sentra_remote_model_weight_training_available: false,
          image_forge_capabilities_endpoint: "/api/sentra/continuum/image-forge-capabilities",
          continuum_one_adaptive_mount_available: true,
          continuum_one_interaction_model: ["Seed", "Ripple", "Proof", "Make", "Reality", "Time"],
          continuum_one_deterministic_build_package: true,
          continuum_one_exact_artifact_approval: true,
          continuum_one_reality_reconciliation: true,
          continuum_one_capabilities_endpoint: "/api/sentra/continuum/one/capabilities",
          external_program_ui_assets_copied: false,
          interior_imaging_available: false,
          calibrated_metrology_available: false,
          hardware_commands_available: false,
          external_upload_available: false,
          purchasing_available: false,
          host,
          configured_port: port,
          data_dir: dataDir,
          continuum: subsystem.kernel.health(),
          sentra_core_bridge: subsystem.coreBridge.status()
        });
        return;
      }

      const handled = await subsystem.handle(req, res, routePath);
      if (handled !== false) return;

      sendJson(res, 404, {
        ok: false,
        error: "Continuum route not found.",
        route: routePath
      });
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: String(error && error.message || error),
        code: error && error.code || "CONTINUUM_RUNTIME_INTERNAL_ERROR"
      });
    }
  });

  return {
    server,
    subsystem,
    host,
    port,
    dataDir,
    start() {
      return new Promise((resolve, reject) => {
        const onError = error => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve(server.address());
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, host);
      });
    },
    stop() {
      return new Promise((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close(error => error ? reject(error) : resolve());
        // Node 22's pooled local fetch connections can keep a loopback test
        // server open after all responses are consumed. Closing remaining
        // connections makes shutdown deterministic and has no production reach.
        if (typeof server.closeAllConnections === "function") server.closeAllConnections();
        else if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
      });
    }
  };
}

if (require.main === module) {
  const runtime = createContinuumServer();
  runtime.start().then(address => {
    const actualPort = typeof address === "object" && address ? address.port : runtime.port;
    console.log("");
    console.log(`SENTRA Continuum Local Production v${RUNTIME_VERSION} is running.`);
    console.log(`Open: http://${runtime.host}:${actualPort}/continuum`);
    console.log(`Project data: ${runtime.dataDir}`);
    const core = runtime.subsystem.coreBridge.status();
    console.log(core.mode === "live_readonly"
      ? "Sentra Core counsel bridge: LIVE READ-ONLY · remote model-weight mutation locked; permanent local Continuum learning active."
      : "Sentra Core counsel bridge: SEALED · Continuum will not imitate or replace Sentra.");
    console.log("Sentra Core and machine authority remain protected and separate.");
    console.log("Press Ctrl+C to stop Continuum.");
    console.log("");
  }).catch(error => {
    console.error("Continuum failed to start:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  RUNTIME_VERSION,
  DEFAULT_HOST,
  DEFAULT_PORT,
  createContinuumServer
};
