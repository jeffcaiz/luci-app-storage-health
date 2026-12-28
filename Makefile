# SPDX-License-Identifier: LicenseRef-NoAnthropic

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-flash-monitor
PKG_LICENSE:=LicenseRef-NoAnthropic
LUCI_TITLE:=Flash Monitor - eMMC/NAND/NVMe/SATA health monitoring and alerts
LUCI_URL:=https://github.com/jeffcaiz/luci-app-flash-monitor
LUCI_MAINTAINER:=Jeff Cai <13936976+jeffcaiz@users.noreply.github.com>
LUCI_DEPENDS:=+luci-base +ucode-mod-fs +ucode-mod-uci
LUCI_PKGARCH:=all

define Package/$(PKG_NAME)/conffiles
/etc/config/flash-monitor
endef

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
