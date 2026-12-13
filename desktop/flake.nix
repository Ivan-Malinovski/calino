{
  description = "Calino desktop: Tauri build of the Calino CalDAV/CardDAV calendar";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: rec {
        calino = pkgs.callPackage ./nix/package.nix { };
        default = calino;
      });

      overlays.default = final: _prev: {
        calino = final.callPackage ./nix/package.nix { };
      };
    };
}
