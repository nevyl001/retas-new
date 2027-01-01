import React, { useEffect, useMemo, useRef, useState } from "react";
import { ClubIdentity, useClubExperience } from "../club-experience";
import { useAccountFeaturesOptional } from "../contexts/AccountFeaturesContext";
import { useUser } from "../contexts/UserContext";
import { deriveAccountPlanSummary } from "../lib/admin/accountPlan";
import {
  navigateCoaching,
  navigateCoachPortal,
  navigateStudentCoaching,
} from "./coaching/coachingNav";
import { useCoachingNavRoles } from "./coaching/useCoachingNavRoles";
import { AccountUpgradeModal } from "./home/AccountUpgradeModal";
import { TablerIcon } from "./ui/TablerIcon";
import "./UserHeader.css";

export const UserHeader: React.FC = () => {
  const { user, userProfile, signOut } = useUser();
  const { branding, isClubBranded } = useClubExperience();
  const features = useAccountFeaturesOptional();
  const {
    canAccessClubCoaching,
    canAccessCoachPortal,
    canAccessStudentCoaching,
  } = useCoachingNavRoles();
  const [showDropdown, setShowDropdown] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const desktopRef = useRef<HTMLDivElement>(null);
  const mobileRef = useRef<HTMLDivElement>(null);

  const planSummary = useMemo(
    () =>
      deriveAccountPlanSummary({
        enabledModes: features?.enabledModes ?? null,
        loading: features?.loading ?? false,
        isClubBranded,
        premiumBrandingEnabled: features?.premiumBrandingEnabled ?? false,
      }),
    [
      features?.enabledModes,
      features?.loading,
      features?.premiumBrandingEnabled,
      isClubBranded,
    ]
  );

  const accountClubName =
    userProfile?.name?.trim() || branding?.nombre?.trim() || "Riviera Open";
  const accountEmail = user?.email ?? userProfile?.email ?? null;

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setShowDropdown(false);

    try {
      await signOut();
    } catch (error) {
      console.error("Error al cerrar sesión:", error);
    } finally {
      setIsSigningOut(false);
    }
  };

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((word) => word[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  useEffect(() => {
    if (!showDropdown) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        desktopRef.current?.contains(target) ||
        mobileRef.current?.contains(target)
      ) {
        return;
      }
      setShowDropdown(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [showDropdown]);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [userProfile?.avatar_url]);

  const closeMenu = () => setShowDropdown(false);

  const planBadgeClass = `user-plan-pill user-plan-pill--${planSummary.tier.toLowerCase()}`;

  const renderAccountMenu = () => (
    <>
      <div className="user-dropdown-summary">
        <div className="user-dropdown-summary__row">
          <strong className="user-dropdown-summary__name">{accountClubName}</strong>
          <span className={planBadgeClass}>{planSummary.tierLabel}</span>
        </div>
        {accountEmail ? (
          <span className="user-dropdown-summary__email">{accountEmail}</span>
        ) : null}
        <span className="user-dropdown-summary__count">
          {planSummary.activeCount}/{planSummary.totalCount} módulos activos
        </span>
      </div>

      <button
        type="button"
        className="user-dropdown-item user-dropdown-item--upgrade"
        role="menuitem"
        onClick={() => {
          closeMenu();
          setShowPlanModal(true);
        }}
      >
        <TablerIcon name="sparkles" size={16} className="user-dropdown-item__icon" />
        <span className="user-dropdown-item__label">Plan y upgrades</span>
        {planSummary.lockedModes.length > 0 ? (
          <span className="user-dropdown-item__meta">
            +{planSummary.lockedModes.length}
          </span>
        ) : null}
      </button>

      {canAccessClubCoaching && (
        <button
          type="button"
          className="user-dropdown-item"
          role="menuitem"
          onClick={() => {
            closeMenu();
            navigateCoaching("/coaching");
          }}
        >
          <TablerIcon name="user-star" size={16} className="user-dropdown-item__icon" />
          <span className="user-dropdown-item__label">Riviera Coaching</span>
        </button>
      )}
      {canAccessCoachPortal && (
        <button
          type="button"
          className="user-dropdown-item"
          role="menuitem"
          onClick={() => {
            closeMenu();
            navigateCoachPortal();
          }}
        >
          <TablerIcon name="clipboard-list" size={16} className="user-dropdown-item__icon" />
          <span className="user-dropdown-item__label">Mi Espacio</span>
        </button>
      )}
      {canAccessStudentCoaching && (
        <button
          type="button"
          className="user-dropdown-item"
          role="menuitem"
          onClick={() => {
            closeMenu();
            navigateStudentCoaching();
          }}
        >
          <TablerIcon name="ball-tennis" size={16} className="user-dropdown-item__icon" />
          <span className="user-dropdown-item__label">Mi Coaching</span>
        </button>
      )}

      <div className="user-dropdown-divider" role="separator" />

      <button
        type="button"
        className="logout-button"
        role="menuitem"
        onClick={handleSignOut}
        disabled={isSigningOut}
      >
        <TablerIcon name="logout" size={16} className="user-dropdown-item__icon" />
        <span>{isSigningOut ? "Cerrando..." : "Cerrar sesión"}</span>
      </button>
    </>
  );

  const avatarContent =
    userProfile?.avatar_url && !avatarLoadFailed ? (
      <img
        src={userProfile.avatar_url}
        alt={userProfile.name}
        className="user-avatar-img"
        onError={() => setAvatarLoadFailed(true)}
      />
    ) : (
      <span className="user-avatar-initials">
        {getInitials(userProfile?.name || user?.email || "U")}
      </span>
    );

  return (
    <>
      <header className="user-header ro-surface-dark">
        <div className="user-header-content">
          <div className="user-header-main">
            <div className="user-header-logo">
              <ClubIdentity variant="header" showTagline={false} />
            </div>

            <div className="user-header-actions desktop-only">
              <div className="user-profile-wrapper" ref={desktopRef}>
                <button
                  type="button"
                  className="user-profile-btn"
                  onClick={() => setShowDropdown((open) => !open)}
                  aria-expanded={showDropdown}
                  aria-haspopup="menu"
                  aria-label="Menú de cuenta"
                >
                  <div className="user-avatar">{avatarContent}</div>
                  <div className="user-info">
                    <span className="user-info-top">
                      <span className="user-name">
                        {userProfile?.name || "Usuario"}
                      </span>
                      {planSummary.resolved ? (
                        <span className={planBadgeClass}>
                          {planSummary.tierLabel}
                        </span>
                      ) : null}
                    </span>
                    <span className="user-email">{user?.email}</span>
                  </div>
                  <TablerIcon
                    name="chevron-down"
                    size={14}
                    className={`user-dropdown-arrow${showDropdown ? " is-open" : ""}`}
                  />
                </button>

                {showDropdown && (
                  <div className="user-dropdown-menu" role="menu">
                    {renderAccountMenu()}
                  </div>
                )}
              </div>
            </div>

            <div className="user-header-mobile mobile-only" ref={mobileRef}>
              <button
                type="button"
                className="user-header-mobile-btn"
                onClick={() => setShowDropdown((open) => !open)}
                aria-expanded={showDropdown}
                aria-haspopup="menu"
                aria-label="Menú de cuenta"
              >
                {planSummary.resolved ? (
                  <span className={`${planBadgeClass} user-plan-pill--mobile`}>
                    {planSummary.tierLabel}
                  </span>
                ) : null}
                <span className="user-header-mobile-avatar user-avatar">
                  {avatarContent}
                </span>
              </button>
              {showDropdown && (
                <div className="user-header-mobile-panel" role="menu">
                  {renderAccountMenu()}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <AccountUpgradeModal
        open={showPlanModal}
        onClose={() => setShowPlanModal(false)}
        clubName={accountClubName}
        email={accountEmail}
        planSummary={planSummary}
      />
    </>
  );
};
